import { decryptSecret } from './secrets.js';

export const monitorKey = 'channelMonitorMinutes';
const day = 86400000;

async function probe(channel) {
  const key = decryptSecret(channel.apiKeyEnc);
  if (channel.apiKeyEnc && !key) return { ok: false, msg: '无法读取渠道密钥' };
  const base = channel.baseUrl.replace(/\/+$/, '');
  const headers = key ? { Authorization: `Bearer ${key}` } : {};
  const signal = AbortSignal.timeout(12000);
  try {
    const paths = base.endsWith('/v1') ? ['/models'] : ['/v1/models', '/models'];
    for (const path of paths) {
      const response = await fetch(base + path, { headers, signal, redirect: 'error' });
      if (!response.ok) {
        if (response.status === 403) {
          // 只保留已知错误类别，不保存可能含有密钥的上游原文。
          const body = await response.json().catch(() => null);
          const code = body?.error?.code ?? body?.code;
          const fallback = new URL(base).hostname === 'login.apipath.top'
            ? '请核对通联密钥类别、有效期、消费上限和 IP 白名单'
            : '上游拒绝访问模型列表，请核对渠道权限';
          const reason = new Map([
            ['insufficient_quota', '可用额度不足'],
            ['invalid_api_key', '密钥无效'],
            ['ip_not_allowed', '来源 IP 未获授权'],
            ['permission_denied', '接口权限不足'],
          ]).get(code);
          return { ok: false, msg: `HTTP 403 · ${reason ?? fallback}` };
        }
        await response.body?.cancel();
        if (path === '/v1/models' && [404, 405].includes(response.status)) continue;
        return { ok: false, msg: `HTTP ${response.status}` };
      }
      const body = await response.json().catch(() => null);
      if (Array.isArray(body?.data) && !body.error && body.success !== false)
        return { ok: true, msg: `连通成功，发现 ${body.data.length} 个模型` };
      if (signal.aborted) break;
    }
    return { ok: false, msg: signal.aborted ? '连接超时' : '模型列表格式异常' };
  } catch {
    return { ok: false, msg: signal.aborted ? '连接超时' : '连接失败' };
  }
}

export async function checkChannel(db, channel, automatic = false) {
  const checkedAt = new Date();
  const { ok, msg } = await probe(channel);
  const latencyMs = Date.now() - checkedAt.getTime();
  return db.$transaction(async tx => {
    // 检测期间若渠道配置已被改动或已有新结果，丢弃旧响应。
    const saved = await tx.channel.updateMany({
      where: { id: channel.id, updatedAt: channel.updatedAt },
      data: { lastTestAt: checkedAt, lastTestOk: ok, lastTestMsg: msg },
    });
    if (!saved.count) return null;
    await tx.channelCheck.create({
      data: { channelId: channel.id, checkedAt, automatic, ok, message: msg, latencyMs },
    });
    return { ok, msg, latencyMs, channel: await tx.channel.findUniqueOrThrow({ where: { id: channel.id } }) };
  });
}

export async function monitorChannels(db, now = new Date()) {
  const policy = await db.setting.findUnique({ where: { key: monitorKey } });
  const minutes = policy?.value;
  if (![5, 15, 30, 60].includes(minutes)) return;
  const due = new Date(now.getTime() - minutes * 60000);
  const where = { status: 1, OR: [{ lastTestAt: null }, { lastTestAt: { lte: due } }] };
  const candidates = await db.channel.findMany({
    where, select: { id: true },
    orderBy: { lastTestAt: { sort: 'asc', nulls: 'first' } }, take: 40,
  });
  for (let i = 0; i < candidates.length; i += 4) {
    // 只在即将发起检测时读取当前批次的渠道配置，跳过刚停用的渠道。
    const current = await db.setting.findUnique({ where: { key: monitorKey } });
    if (current?.value !== minutes) return;
    const ids = candidates.slice(i, i + 4).map(c => c.id);
    const rows = await db.channel.findMany({ where: { ...where, id: { in: ids } } });
    await Promise.all(rows.map(c => checkChannel(db, c, true)));
  }
}

export async function channelStats(db, days) {
  const since = new Date(Date.now() - days * day).toISOString();
  const rows = await db.$queryRaw`
    WITH checks AS (
      SELECT "channelId", count(*)::int checks, count(*) FILTER (WHERE NOT ok)::int failures,
        round(avg("latencyMs"))::int latency
      FROM channel_checks WHERE "checkedAt" >= ${since}::timestamp GROUP BY "channelId"
    ), tasks AS (
      SELECT "channelId", "billingState", meta FROM generation_tasks
      WHERE "createdAt" >= ${since}::timestamp AND "billingState" IS NOT NULL
    ), totals AS (
      SELECT "channelId", count(*)::int tasks,
        count(*) FILTER (WHERE "billingState"='released')::int released,
        count(*) FILTER (WHERE "billingState"='review')::int review
      FROM tasks GROUP BY "channelId"
    ), switches AS (
      SELECT change->>'fromId' source, count(*)::int switches
      FROM tasks CROSS JOIN LATERAL jsonb_array_elements(meta->'failovers') change
      GROUP BY source
    )
    SELECT c.id::text id, c.name, c.status, c."lastTestAt", c."lastTestOk", c."lastTestMsg",
      coalesce(h.checks,0) checks, coalesce(h.failures,0) failures, latency,
      coalesce(t.tasks,0) tasks, coalesce(released,0) released, coalesce(review,0) review,
      coalesce(s.switches,0) switches
    FROM channels c LEFT JOIN checks h ON h."channelId"=c.id
    LEFT JOIN totals t ON t."channelId"=c.id LEFT JOIN switches s ON s.source=c.id::text
    ORDER BY c.status DESC, c."lastTestOk" ASC NULLS LAST, c.id DESC`;
  const policy = await db.setting.findUnique({ where: { key: monitorKey } });
  return { rows, minutes: policy?.value ?? 0 };
}
