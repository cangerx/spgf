import { blockPrompt, gateReview } from '../lib/moderation.js';
import multer from 'multer';
import {
  pickChannelForModel,
  upstreamBase,
  upstreamHeaders,
  forwardJson,
  streamUpstream,
} from '../lib/gateway.js';
import { reserve, switchChannel, finish, check, modelAccess, catalogPrice } from '../lib/billing.js';
import { loadRiskSettings } from '../lib/risk.js';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 },
});
const videoPath = (t) =>
  `/v1/videos/${encodeURIComponent(t.upstreamId ?? t.id)}`;
function publicVideo(data, id) {
  return {
    ...data,
    id,
    ...('task_id' in data && { task_id: id }),
    ...('taskId' in data && { taskId: id }),
  };
}
async function videoResult(db, task, data, create = false) {
  const upstreamId = String(data.id ?? data.task_id ?? data.taskId ?? '');
  const url =
    data.result?.url ||
    data.video_url ||
    data.content?.video_url ||
    data.content?.url ||
    data.url;
  const status = String(data.status ?? '').toLowerCase();
  const failed =
    !!data.error ||
    ['failed', 'error', 'cancelled', 'canceled'].includes(status);
  const done =
    ['completed', 'success', 'succeeded'].includes(status) ||
    (!status && !!url);
  const state = failed
    ? 'released'
    : done
    ? 'settled'
    : create && !upstreamId
    ? 'review'
    : 'held';
  return finish(db, task.id, state, {
    ...(create && upstreamId && { upstreamId }),
    status: failed ? 'failed' : done ? 'completed' : status || 'submitted',
    ...(typeof url === 'string' && { upstreamUrl: url }),
    error: failed
      ? '上游报告生成失败'
      : state === 'review'
      ? '上游未返回任务号'
      : null,
  });
}
async function submit(channel, path, req, risk) {
  const options = {
    ...(risk.submitTimeoutSeconds && { signal: AbortSignal.timeout(risk.submitTimeoutSeconds * 1000) }),
    ...(risk.failoverEnabled && { redirect: 'error' }),
  };
  if (!req.files?.length)
    return forwardJson(channel, path, { method: 'POST', body: req.body, ...options });
  const form = new FormData();
  for (const [k, v] of Object.entries(req.body))
    if (Array.isArray(v)) {
      for (const item of v) form.append(`${k}[]`, typeof item === 'object' ? JSON.stringify(item) : String(item));
    } else if (v != null) form.append(k, String(v));
  for (const f of req.files)
    form.append(
      f.fieldname,
      new Blob([f.buffer], { type: f.mimetype }),
      f.originalname || f.fieldname
    );
  return fetch(upstreamBase(channel) + path, {
    method: 'POST',
    headers: upstreamHeaders(channel),
    body: form,
    ...options,
  });
}
// 只接受空响应或常规限流错误。任务号、结果、非标准响应都留给财务复核。
async function rejectedByRateLimit(up) {
  if (up.headers.has('location') || up.headers.has('x-task-id')) return false;
  const text = (await up.text()).trim();
  if (!text) return true;
  const body = JSON.parse(text);
  const simpleFields = (obj, keys) =>
    obj != null && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.entries(obj).every(([key, value]) =>
      keys.includes(key) && (value == null || ['string', 'number'].includes(typeof value)));
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return false;
  const { error, ...fields } = body;
  return simpleFields(fields, ['message', 'code', 'type', 'detail']) &&
    (error == null || typeof error === 'string' ||
      simpleFields(error, ['message', 'code', 'type', 'param']));
}

async function attemptSubmission(channel, path, req, risk) {
  let up;
  try {
    up = await submit(channel, path, req, risk);
  } catch (error) {
    const code = error.cause?.code;
    if (!risk.failoverEnabled || !['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code))
      throw error;
    return { status: 502, reason: code, retryable: true, message: '上游连接失败' };
  }
  if (up.ok) return { up };
  const { status } = up;
  const reason = `HTTP ${status}`;
  if (status === 429) {
    if (!await rejectedByRateLimit(up)) throw Error('上游受理状态不明');
    return { status, reason, retryable: true, message: '上游拒绝请求' };
  }
  await up.body?.cancel();
  const uncertain = status >= 500 || status === 408;
  return { status, reason, uncertain, message: uncertain ? '上游状态待核对' : '上游拒绝请求' };
}

async function readChat(up, res) {
  const decoder = new TextDecoder();
  let usage;
  let pending = '',
    complete = false,
    failed = false;
  res.set('Content-Type', 'text/event-stream');
  function inspect(line) {
    if (!line.startsWith('data:')) return;
    const text = line.slice(5).trim();
    if (text === '[DONE]') {
      complete = true;
      return;
    }
    try {
      const data = JSON.parse(text);
      if (data.error) failed = true;
      if (data.usage) usage = data.usage;
      if (data.choices?.some((c) => c.finish_reason)) complete = true;
    } catch {
      /* SSE comments */
    }
  }
  for await (const part of up.body) {
    if (!res.destroyed) res.write(part);
    pending += decoder.decode(part, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop();
    lines.forEach(inspect);
  }
  inspect(pending);
  return { usage, state: failed ? 'released' : complete ? 'settled' : 'review' };
}
export default function registerGatewayRoutes(app, { prisma, userAuth }) {
  const reviewFor = (taskId) => prisma.contentReview.findUnique({
    where: { taskId }, select: { taskId: true, mode: true, status: true },
  });
  const optionalUser = (req, res, next) =>
    req.get('authorization') ? userAuth(req, res, next) : next();
  app.get('/v1/models', optionalUser, async (req, res) => {
    const { groups, discount } = modelAccess(req.user);
    res.set('Cache-Control', 'private, no-store').vary('Authorization');
    const rows = await prisma.model.findMany({
      where: { status: 1, visibleGroups: { hasSome: groups } },
      orderBy: [{ isHot: 'desc' }, { hotSort: 'desc' }, { id: 'asc' }],
      include: {
        channels: {
          where: { enabled: true, channel: { status: 1 } },
          select: { id: true },
        },
      },
    });
    res.json({
      object: 'list',
      data: rows.map((m) => ({
        id: m.modelKey,
        object: 'model',
        owned_by: 'spgf',
        name: m.displayName,
        type: m.type,
        capability: m.type === 'llm' ? 'text' : m.type,
        coverUrl: m.coverUrl,
        description: m.description,
        tags: m.tags,
        params: m.params,
        ...catalogPrice(m, discount),
        isHot: m.isHot,
        hotBadge: m.hotBadge,
        available: m.channels.length > 0,
      })),
    });
  });
  for (const [path, kind] of [
    ['/v1/videos', 'video'],
    ['/v1/images/generations', 'image'],
    ['/v1/images/edits', 'image'],
    ['/v1/chat/completions', 'chat'],
  ]) {
    app.post(path, userAuth, upload.any(), async (req, res) => {
      let task;
      try {
        check(
          typeof req.body?.model === 'string' && req.body.model,
          '缺少模型'
        );
        const picked = await pickChannelForModel(prisma, req.body.model);
        check(!picked.error, picked.message, 404);
        const { model } = picked;
        if (await blockPrompt(prisma, req, kind))
          return res.status(422).json({ code: 'PROMPT_BLOCKED', message: '提示词未通过审核，请修改后重试' });
        const risk = await loadRiskSettings(prisma);
        const [primary] = model.channels;
        const bindings = risk.failoverEnabled
          ? model.channels.filter(b => b.protocolScript === primary.protocolScript)
          : [primary];
        task = await reserve(prisma, req, model, bindings, kind, risk);
        res.set('X-Task-Id', task.id);
        let up;
        for (const [index, binding] of bindings.entries()) {
          const attempt = await attemptSubmission(binding.channel, path, req, risk);
          if (attempt.up) {
            up = attempt.up;
            break;
          }
          const next = bindings[index + 1];
          if (attempt.retryable && next) {
            task = await switchChannel(prisma, task, next, attempt.reason);
            continue;
          }
          await finish(prisma, task.id, attempt.uncertain ? 'review' : 'released', {
            status: attempt.uncertain ? 'unknown' : 'failed',
            error: attempt.reason,
          });
          return res.status(attempt.status).json({ message: attempt.message, taskId: task.id });
        }
        if (
          kind === 'chat' &&
          up.headers.get('content-type')?.includes('text/event-stream')
        ) {
          const { state, usage } = await readChat(up, res);
          await finish(
            prisma,
            task.id,
            state,
            state === 'review'
              ? { status: 'unknown', error: '未收到流结束标志' }
              : {}, undefined, [], usage
          );
          return res.end();
        }
        const data = await up.json();
        if (kind === 'video') {
          const saved = await videoResult(prisma, task, data, true);
          if (saved.billingState === 'review')
            return res
              .status(502)
              .json({ message: '上游结果待核对', taskId: task.id });
          if (gateReview(res, await reviewFor(task.id))) return;
          if (saved.billingState !== 'settled' && task.quote.reviewMode === 'pre')
            return res.status(up.status).json({ id: task.id, status: saved.status });
          return res.status(up.status).json(publicVideo(data, task.id));
        }
        const images = kind === 'image' && Array.isArray(data?.data)
          ? data.data.filter(i => i?.url || i?.b64_json)
              .map(i => i.url ? { url: i.url } : { b64_json: i.b64_json })
          : [];
        const count = images.length;
        const valid = kind === 'image' ? count > 0 : !!data?.choices?.length;
        const state = data?.error ? 'released' : valid ? 'settled' : 'review';
        await finish(prisma, task.id, state, {
          ...(count && { meta: { ...task.meta, count } }),
          ...(!valid && {
            status: data?.error ? 'failed' : 'unknown',
            error: '未收到有效结果',
          }),
        }, undefined, images, data?.usage);
        if (kind === 'image') {
          if (state !== 'settled' && task.quote.reviewMode === 'pre')
            return res.status(502).json({ id: task.id, message: '未收到有效结果' });
          if (state === 'settled' && gateReview(res, await reviewFor(task.id))) return;
        }
        return res.status(state === 'settled' ? up.status : 502).json(data);
      } catch (e) {
        if (task)
          await finish(prisma, task.id, 'review', {
            status: 'unknown',
            error: e.name === 'TimeoutError' ? '生成请求超时，请核对上游' : '提交或响应异常，请核对上游',
          }).catch(() => {});
        if (res.headersSent) return res.end();
        return res
          .status(e.billing ? e.status : 502)
          .json({
            message: e.billing ? e.message : '上游结果待核对',
            taskId: task?.id ?? e.taskId,
          });
      }
    });
  }
  async function refresh(task, channel) {
    const up = await forwardJson(channel, videoPath(task), {
      signal: AbortSignal.timeout(20000),
    });
    if (!up.ok) return { status: up.status, data: { message: '查询上游失败' } };
    const data = await up.json();
    const saved = await videoResult(prisma, task, data);
    if (saved.billingState === 'released')
      return { status: 200, data: { id: task.id, status: 'failed' } };
    if (task.quote?.reviewMode === 'pre' && saved.billingState !== 'settled')
      return { status: 200, data: { id: task.id, status: saved.status } };
    return { status: 200, data: publicVideo(data, task.id) };
  }
  for (const content of [false, true])
    app.get(
      '/v1/videos/:id' + (content ? '/content' : ''),
      userAuth,
      async (req, res) => {
        const task = await prisma.generationTask.findFirst({
          where: { id: req.params.id, userId: req.user.id, kind: 'video' },
        });
        if (!task) return res.status(404).json({ message: '任务不存在' });
        if (gateReview(res, await reviewFor(task.id))) return;
        if (
          task.billingState === 'released' ||
          (task.billingState && !task.upstreamId)
        ) {
          if (content && task.billingState === 'settled' && task.upstreamUrl)
            return res.redirect(task.upstreamUrl);
          return res
            .status(content ? 409 : 200)
            .json({
              id: task.id,
              status: task.status,
              ...(task.billingState === 'settled' && { url: task.upstreamUrl }),
            });
        }
        const channel =
          task.channelId &&
          (await prisma.channel.findUnique({ where: { id: task.channelId } }));
        if (!channel) return res.status(410).json({ message: '渠道已删除' });
        try {
          if (!content) {
            const result = await refresh(task, channel);
            if (gateReview(res, await reviewFor(task.id))) return;
            return res.status(result.status).json(result.data);
          }
          if (task.billingState && task.billingState !== 'settled')
            return res.status(409).json({ message: '等待任务完成' });
          const up = await forwardJson(channel, videoPath(task) + '/content');
          if ([404, 405].includes(up.status) && task.upstreamUrl)
            return res.redirect(task.upstreamUrl);
          await streamUpstream(up, res);
        } catch {
          if (!res.headersSent)
            res.status(502).json({ message: '上游查询异常' });
        }
      }
    );
  // 客户端关闭后继续核对视频，查询失败不等于生成失败。
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const stale = new Date(Date.now() - 86400000);
      await prisma.generationTask.updateMany({
        where: { billingState: 'held', createdAt: { lt: stale } },
        data: { billingState: 'review', error: '超过 24 小时未确认' },
      });
      const tasks = await prisma.generationTask.findMany({
        where: {
          billingState: 'held',
          kind: 'video',
          upstreamId: { not: null },
          updatedAt: { lt: new Date(Date.now() - 60000) },
        },
        orderBy: { updatedAt: 'asc' },
        take: 20,
      });
      for (const t of tasks) {
        try {
          const channel = await prisma.channel.findUniqueOrThrow({
            where: { id: t.channelId },
          });
          const r = await refresh(t, channel);
          if (r.status !== 200) throw Error();
        } catch {
          await prisma.generationTask.updateMany({
            where: { id: t.id, billingState: 'held' },
            data: { error: '状态查询失败，将重试' },
          });
        }
      }
    } catch {
      console.error('billing reconciliation failed');
    } finally {
      busy = false;
    }
  }, 60000).unref();
}
