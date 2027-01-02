import { channelStats, monitorKey, checkChannel } from '../lib/channel-monitor.js';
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

export default function registerChannelRoutes(app, { prisma, auth, requireRole, writeAudit }) {
  // 与渠道管理共用 superadmin / operator 权限。
  app.get('/api/admin/channels/monitor', async (req, res) => {
    const days = req.query.days ?? '1';
    if (!['1', '7', '30'].includes(days)) return res.status(400).json({ message: '统计周期无效' });
    res.json({ code: 0, data: await channelStats(prisma, Number(days)) });
  });

  app.put('/api/admin/channels/monitor', async (req, res) => {
    const minutes = req.body?.minutes;
    if (![0, 5, 15, 30, 60].includes(minutes))
      return res.status(400).json({ message: '检测间隔无效' });
    await prisma.setting.upsert({
      where: { key: monitorKey }, create: { key: monitorKey, value: minutes }, update: { value: minutes },
    });
    await writeAudit(req, 'channel.monitor', 'settings', monitorKey, { minutes });
    res.json({ code: 0, data: { minutes } });
  });

  app.get('/api/admin/channels/:id/checks', async (req, res) => {
    if (!/^[1-9]\d{0,17}$/.test(req.params.id)) return res.status(400).json({ message: '渠道编号无效' });
    const rows = await prisma.channelCheck.findMany({
      where: { channelId: BigInt(req.params.id) },
      orderBy: { checkedAt: 'desc' }, take: 20,
      select: { checkedAt: true, automatic: true, ok: true, latencyMs: true, message: true },
    });
    res.json({ code: 0, data: rows });
  });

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
    const { name, type = 'newapi', baseUrl, apiKey, remark, status = 1 } = req.body || {};
    if (!name || !baseUrl) return res.status(400).json({ code: 'BAD_REQUEST', message: '名称和 Base URL 必填' });
    if (!CHANNEL_TYPES.includes(type)) return res.status(400).json({ code: 'BAD_REQUEST', message: '不支持的渠道类型' });
    if (![0, 1].includes(status)) return res.status(400).json({ message: '渠道状态无效' });
    const c = await prisma.channel.create({
      data: { name, type, baseUrl, status, apiKeyEnc: encryptSecret(apiKey), remark },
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
    if (apiKey || baseUrl !== undefined) {
      const current = await prisma.channel.findUnique({ where: { id }, select: { baseUrl: true } });
      if (apiKey || baseUrl !== current?.baseUrl)
        Object.assign(data, { lastTestAt: null, lastTestOk: null, lastTestMsg: null });
    }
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
    const result = await checkChannel(prisma, c);
    if (!result) return res.status(409).json({ message: '渠道已更新，请重新检测' });
    res.json({ code: 0, data: { ...result, channel: fmt(result.channel) } });
  });
}
