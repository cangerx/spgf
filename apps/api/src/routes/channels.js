import { encryptSecret, decryptSecret, maskKey } from '../lib/secrets.js';

const CHANNEL_TYPES = ['newapi', 'openai_compatible', 'official', 'custom'];

const fmt = (c) => {
  const plain = c.apiKeyEnc ? decryptSecret(c.apiKeyEnc) : null;
  return {
    id: c.id.toString(),
    name: c.name,
    type: c.type,
    baseUrl: c.baseUrl,
    apiKeyMasked: plain ? maskKey(plain) : '',
    hasApiKey: !!plain,
    status: c.status,
    remark: c.remark,
    lastTestAt: c.lastTestAt,
    lastTestOk: c.lastTestOk,
    lastTestMsg: c.lastTestMsg,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
};

async function testChannel(c) {
  const key = c.apiKeyEnc ? decryptSecret(c.apiKeyEnc) : null;
  const base = String(c.baseUrl || '').replace(/\/+$/, '');
  if (!base) return { ok: false, msg: 'Base URL 为空' };
  const headers = key ? { Authorization: `Bearer ${key}` } : {};
  const urls = [`${base}/v1/models`, `${base}/models`];
  let lastMsg = '未知错误';
  for (const url of urls) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
      if (r.ok) {
        const j = await r.json().catch(() => null);
        const count = Array.isArray(j?.data) ? j.data.length : 0;
        return { ok: true, msg: `连通成功，发现 ${count} 个模型` };
      }
      lastMsg = `HTTP ${r.status}`;
    } catch (e) {
      lastMsg = e.name === 'TimeoutError' ? '连接超时' : e.message;
    }
  }
  return { ok: false, msg: lastMsg };
}

export default function registerChannelRoutes(app, { prisma, auth, requireRole, writeAudit }) {
  // 列表
  app.get('/api/admin/channels', auth, async (req, res) => {
    const { current = '1', pageSize = '20', keyword = '' } = req.query;
    const where = keyword
      ? { OR: [{ name: { contains: keyword } }, { baseUrl: { contains: keyword } }] }
      : {};
    const [total, rows] = await Promise.all([
      prisma.channel.count({ where }),
      prisma.channel.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (Number(current) - 1) * Number(pageSize),
        take: Number(pageSize),
        include: { _count: { select: { modelChannels: true } } },
      }),
    ]);
    res.json({
      code: 0,
      data: { total, rows: rows.map((c) => ({ ...fmt(c), modelCount: c._count.modelChannels })) },
    });
  });

  // 全部渠道（下拉选择用）
  app.get('/api/admin/channels/all', auth, async (_req, res) => {
    const rows = await prisma.channel.findMany({ orderBy: { id: 'desc' } });
    res.json({ code: 0, data: rows.map((c) => ({ id: c.id.toString(), name: c.name, type: c.type, status: c.status })) });
  });

  // 新建
  app.post('/api/admin/channels', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const { name, type = 'newapi', baseUrl, apiKey, remark } = req.body || {};
    if (!name || !baseUrl) return res.status(400).json({ code: 'BAD_REQUEST', message: '名称和 Base URL 必填' });
    if (!CHANNEL_TYPES.includes(type)) return res.status(400).json({ code: 'BAD_REQUEST', message: '不支持的渠道类型' });
    const c = await prisma.channel.create({
      data: { name, type, baseUrl, apiKeyEnc: encryptSecret(apiKey), remark },
    });
    await writeAudit(req, 'channel.create', 'channel', c.id, { name, type, baseUrl });
    res.json({ code: 0, data: fmt(c) });
  });

  // 修改（apiKey 留空表示不修改）
  app.put('/api/admin/channels/:id', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    const { name, type, baseUrl, apiKey, remark, status } = req.body || {};
    const data = {};
    if (name !== undefined) data.name = name;
    if (type !== undefined) data.type = type;
    if (baseUrl !== undefined) data.baseUrl = baseUrl;
    if (remark !== undefined) data.remark = remark;
    if (status !== undefined) data.status = Number(status);
    if (apiKey) data.apiKeyEnc = encryptSecret(apiKey);
    const c = await prisma.channel.update({ where: { id }, data });
    await writeAudit(req, 'channel.update', 'channel', id, { name: c.name });
    res.json({ code: 0, data: fmt(c) });
  });

  // 删除
  app.delete('/api/admin/channels/:id', auth, requireRole('superadmin'), async (req, res) => {
    const id = BigInt(req.params.id);
    const bound = await prisma.modelChannel.count({ where: { channelId: id } });
    if (bound > 0) return res.status(409).json({ code: 'CHANNEL_IN_USE', message: `仍有 ${bound} 个模型绑定此渠道，请先解绑` });
    await prisma.channel.delete({ where: { id } });
    await writeAudit(req, 'channel.delete', 'channel', id, {});
    res.json({ code: 0, data: { ok: true } });
  });

  // 连通性测试
  app.post('/api/admin/channels/:id/test', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    const c = await prisma.channel.findUnique({ where: { id } });
    if (!c) return res.status(404).json({ code: 'NOT_FOUND', message: '渠道不存在' });
    const result = await testChannel(c);
    const updated = await prisma.channel.update({
      where: { id },
      data: { lastTestAt: new Date(), lastTestOk: result.ok, lastTestMsg: result.msg },
    });
    res.json({ code: 0, data: { ok: result.ok, msg: result.msg, channel: fmt(updated) } });
  });
}
