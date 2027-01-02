import multer from 'multer';
import {
  pickChannelForModel,
  upstreamBase,
  upstreamHeaders,
  forwardJson,
  pipeUpstream,
  streamUpstream,
} from '../lib/gateway.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } });

// 从响应 JSON 里提取任务 ID 与状态（兼容 id / task_id）
const extractTaskId = (data) => data?.id ?? data?.task_id ?? data?.taskId ?? null;
const extractStatus = (data) => data?.status ?? null;

export default function registerGatewayRoutes(app, { prisma, userAuth }) {
  // ---------- OpenAI 兼容模型列表（模型广场数据源，主站渠道拉取也用它） ----------
  // 说明：/v1/models 返回 OpenAI list 形状，附加平台元数据（capability/price/hot 等）。
  app.get('/v1/models', async (_req, res) => {
    const rows = await prisma.model.findMany({
      where: { status: 1 },
      orderBy: [{ isHot: 'desc' }, { hotSort: 'desc' }, { id: 'asc' }],
      include: { channels: { where: { enabled: true, channel: { status: 1 } }, orderBy: { priority: 'asc' } } },
    });
    res.json({
      object: 'list',
      data: rows.map((m) => ({
        id: m.modelKey,
        object: 'model',
        owned_by: 'spgf',
        // ---- 平台扩展字段 ----
        name: m.displayName,
        type: m.type,
        capability: m.type, // 主站按 capability 归类用途
        coverUrl: m.coverUrl,
        description: m.description,
        tags: m.tags,
        params: m.params,
        priceType: m.priceType,
        price: Number(m.price),
        visibleGroups: m.visibleGroups,
        isHot: m.isHot,
        hotBadge: m.hotBadge,
        available: m.channels.length > 0,
      })),
    });
  });

  // ---------- 视频生成：创建任务（JSON 或 multipart 均可） ----------
  app.post('/v1/videos', userAuth, upload.any(), async (req, res) => {
    const modelKey = req.body?.model;
    if (!modelKey) return res.status(400).json({ code: 'BAD_REQUEST', message: '缺少 model 字段' });
    const picked = await pickChannelForModel(prisma, modelKey);
    if (picked.error) return res.status(404).json({ code: picked.error, message: picked.message });
    const { model, channel } = picked;
    const base = upstreamBase(channel);
    if (!base) return res.status(500).json({ code: 'CHANNEL_MISCONFIGURED', message: '渠道未配置 baseUrl' });

    try {
      let upstream;
      if (req.files?.length) {
        // multipart：重建 FormData 转发
        const form = new FormData();
        for (const [key, value] of Object.entries(req.body)) {
          if (value !== undefined && value !== null) form.append(key, String(value));
        }
        for (const f of req.files) {
          form.append(f.fieldname, new Blob([f.buffer], { type: f.mimetype }), f.originalname || f.fieldname);
        }
        upstream = await fetch(`${base}/v1/videos`, { method: 'POST', headers: upstreamHeaders(channel), body: form });
      } else {
        upstream = await forwardJson(channel, '/v1/videos', { method: 'POST', body: req.body });
      }
      const text = await upstream.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        if (!upstream.ok) return res.status(upstream.status || 502).json({ code: 'UPSTREAM_ERROR', message: text.slice(0, 500) });
        return res.status(502).json({ code: 'UPSTREAM_ERROR', message: '上游返回了无法解析的内容' });
      }
      if (!upstream.ok) {
        return res.status(upstream.status).json(data?.error ? data : { code: 'UPSTREAM_ERROR', message: data?.message || JSON.stringify(data).slice(0, 500) });
      }
      const taskId = extractTaskId(data);
      if (taskId) {
        const immediate = data.result?.url || data.video_url || data.url;
        await prisma.generationTask.upsert({
          where: { id: String(taskId) },
          update: { status: immediate ? 'completed' : String(extractStatus(data) || 'submitted'), upstreamUrl: immediate || null },
          create: {
            id: String(taskId),
            userId: req.user.id,
            modelId: model.id,
            modelKey,
            channelId: channel.id,
            kind: 'video',
            status: immediate ? 'completed' : String(extractStatus(data) || 'submitted'),
            upstreamUrl: immediate || null,
            meta: { seconds: req.body?.seconds ?? null, size: req.body?.size ?? null, withRefs: Boolean(req.files?.length) },
          },
        });
      }
      res.status(upstream.status).json(data);
    } catch (e) {
      console.error('gateway /v1/videos failed', e.message);
      res.status(502).json({ code: 'UPSTREAM_UNAVAILABLE', message: `上游渠道不可用：${e.message}` });
    }
  });

  // ---------- 视频任务查询 / 下载 ----------
  app.get('/v1/videos/:id', userAuth, async (req, res) => {
    const task = await prisma.generationTask.findUnique({ where: { id: req.params.id } });
    if (!task) return res.status(404).json({ code: 'TASK_NOT_FOUND', message: '任务不存在' });
    const channel = task.channelId ? await prisma.channel.findUnique({ where: { id: task.channelId } }) : null;
    if (!channel) return res.status(410).json({ code: 'CHANNEL_GONE', message: '任务对应渠道已删除' });
    try {
      const upstream = await forwardJson(channel, `/v1/videos/${encodeURIComponent(req.params.id)}`);
      const text = await upstream.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch { /* 非 JSON 忽略 */ }
      if (upstream.ok && data) {
        const status = extractStatus(data);
        const url = data.result?.url || data.video_url || data.url || data.content?.video_url || data.content?.url || null;
        if (status || url) {
          await prisma.generationTask.update({
            where: { id: task.id },
            data: { ...(status ? { status: String(status) } : {}), ...(url ? { upstreamUrl: url } : {}) },
          });
        }
        return res.status(upstream.status).json(data);
      }
      res.status(upstream.status);
      res.set('Content-Type', upstream.headers.get('content-type') || 'application/json');
      res.send(text);
    } catch (e) {
      res.status(502).json({ code: 'UPSTREAM_UNAVAILABLE', message: e.message });
    }
  });

  app.get('/v1/videos/:id/content', userAuth, async (req, res) => {
    const task = await prisma.generationTask.findUnique({ where: { id: req.params.id } });
    if (!task) return res.status(404).json({ code: 'TASK_NOT_FOUND', message: '任务不存在' });
    const channel = task.channelId ? await prisma.channel.findUnique({ where: { id: task.channelId } }) : null;
    if (!channel) return res.status(410).json({ code: 'CHANNEL_GONE', message: '任务对应渠道已删除' });
    try {
      const upstream = await forwardJson(channel, `/v1/videos/${encodeURIComponent(req.params.id)}/content`);
      if (upstream.status === 404 || upstream.status === 405) {
        // 部分上游不支持 content 端点，直接重定向到成品 URL
        if (task.upstreamUrl) return res.redirect(task.upstreamUrl);
      }
      await streamUpstream(upstream, res);
    } catch (e) {
      res.status(502).json({ code: 'UPSTREAM_UNAVAILABLE', message: e.message });
    }
  });

  // ---------- 图片生成 / 编辑 ----------
  const imageProxy = async (req, res, path, useMultipart) => {
    const modelKey = req.body?.model;
    if (!modelKey) return res.status(400).json({ code: 'BAD_REQUEST', message: '缺少 model 字段' });
    const picked = await pickChannelForModel(prisma, modelKey);
    if (picked.error) return res.status(404).json({ code: picked.error, message: picked.message });
    const { model, channel } = picked;
    try {
      let upstream;
      if (useMultipart && req.files?.length) {
        const form = new FormData();
        for (const [key, value] of Object.entries(req.body)) {
          if (value !== undefined && value !== null) form.append(key, String(value));
        }
        for (const f of req.files) {
          form.append(f.fieldname, new Blob([f.buffer], { type: f.mimetype }), f.originalname || f.fieldname);
        }
        upstream = await fetch(`${upstreamBase(channel)}${path}`, { method: 'POST', headers: upstreamHeaders(channel), body: form });
      } else {
        upstream = await forwardJson(channel, path, { method: 'POST', body: req.body });
      }
      const text = await upstream.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        return res.status(502).json({ code: 'UPSTREAM_ERROR', message: text.slice(0, 500) });
      }
      if (upstream.ok) {
        const urls = (data?.data || []).map((item) => item?.url || item?.b64_json).filter(Boolean);
        await prisma.generationTask.create({
          data: {
            id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            userId: req.user.id,
            modelId: model.id,
            modelKey,
            channelId: channel.id,
            kind: 'image',
            status: 'completed',
            upstreamUrl: urls[0] || null,
            meta: { count: urls.length },
          },
        });
      }
      res.status(upstream.status).json(data);
    } catch (e) {
      res.status(502).json({ code: 'UPSTREAM_UNAVAILABLE', message: e.message });
    }
  };

  app.post('/v1/images/generations', userAuth, upload.any(), (req, res) => imageProxy(req, res, '/v1/images/generations', false));
  app.post('/v1/images/edits', userAuth, upload.any(), (req, res) => imageProxy(req, res, '/v1/images/edits', true));

  // ---------- 文本对话（流式透传） ----------
  app.post('/v1/chat/completions', userAuth, async (req, res) => {
    const modelKey = req.body?.model;
    if (!modelKey) return res.status(400).json({ code: 'BAD_REQUEST', message: '缺少 model 字段' });
    const picked = await pickChannelForModel(prisma, modelKey);
    if (picked.error) return res.status(404).json({ code: picked.error, message: picked.message });
    const { model, channel } = picked;
    try {
      const upstream = await forwardJson(channel, '/v1/chat/completions', { method: 'POST', body: req.body });
      if (!upstream.ok) return pipeUpstream(upstream, res);
      await streamUpstream(upstream, res);
      await prisma.generationTask.create({
        data: {
          id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          userId: req.user.id,
          modelId: model.id,
          modelKey,
          channelId: channel.id,
          kind: 'chat',
          status: 'completed',
        },
      });
    } catch (e) {
      res.status(502).json({ code: 'UPSTREAM_UNAVAILABLE', message: e.message });
    }
  });
}
