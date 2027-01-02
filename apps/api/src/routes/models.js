import { validRate } from '../lib/token-pricing.js';
import registerModelImport from './model-import.js';
const MODEL_TYPES = ['video', 'image', 'audio', 'llm'];

const fmt = (m) => ({
  id: m.id.toString(),
  modelKey: m.modelKey,
  displayName: m.displayName,
  type: m.type,
  coverUrl: m.coverUrl,
  description: m.description,
  tags: m.tags,
  params: m.params,
  priceType: m.priceType,
  referenceVideoPrice: m.referenceVideoPrice == null ? null : Number(m.referenceVideoPrice),
  billReferenceVideo: m.type === 'video' && m.priceType === 'per_second' && m.billReferenceVideo,
  price: Number(m.price),
  outputPrice: m.outputPrice == null ? null : Number(m.outputPrice),
  status: m.status,
  visibleGroups: m.visibleGroups,
  reviewMode: m.reviewMode,
  isHot: m.isHot,
  hotSort: m.hotSort,
  hotBadge: m.hotBadge,
  createdAt: m.createdAt,
  channels: (m.channels || []).map((mc) => ({
    id: mc.id.toString(),
    channelId: mc.channelId.toString(),
    channelName: mc.channel?.name,
    channelType: mc.channel?.type,
    channelStatus: mc.channel?.status,
    outputCost: mc.outputCost == null ? null : Number(mc.outputCost),
    unitCost: mc.unitCost == null ? null : Number(mc.unitCost),
    referenceCost: mc.referenceCost == null ? null : Number(mc.referenceCost),
    priority: mc.priority,
    protocolScript: mc.protocolScript,
    enabled: mc.enabled,
  })),
});

const parseBindings = (channels) =>
  Array.isArray(channels)
    ? channels.map((c, i) => ({
        channelId: BigInt(c.channelId),
        outputCost: c.outputCost ?? null,
        unitCost: c.unitCost ?? null,
        referenceCost: c.referenceCost ?? null,
        priority: Number(c.priority ?? i + 1),
        protocolScript: c.protocolScript || 'openai-video',
        enabled: c.enabled !== false,
      }))
    : undefined;

export default function registerModelRoutes(app, { prisma, auth, requireRole, writeAudit }) {
  registerModelImport(app, prisma);
  // ---------- 管理端：模型目录 ----------
  app.get('/api/admin/models', auth, async (req, res) => {
    const { current = '1', pageSize = '20', keyword = '', type = '' } = req.query;
    const where = {
      ...(type ? { type } : {}),
      ...(keyword ? { OR: [{ modelKey: { contains: keyword } }, { displayName: { contains: keyword } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.model.count({ where }),
      prisma.model.findMany({
        where,
        orderBy: [{ isHot: 'desc' }, { hotSort: 'desc' }, { id: 'desc' }],
        skip: (Number(current) - 1) * Number(pageSize),
        take: Number(pageSize),
        include: { channels: { include: { channel: true }, orderBy: { priority: 'asc' } } },
      }),
    ]);
    res.json({ code: 0, data: { total, rows: rows.map(fmt) } });
  });

  app.get('/api/admin/models/:id', auth, async (req, res) => {
    const m = await prisma.model.findUnique({
      where: { id: BigInt(req.params.id) },
      include: { channels: { include: { channel: true }, orderBy: { priority: 'asc' } } },
    });
    if (!m) return res.status(404).json({ code: 'NOT_FOUND', message: '模型不存在' });
    res.json({ code: 0, data: fmt(m) });
  });

  const validGroups = async (groups) => {
    if (groups === undefined) return true;
    if (!Array.isArray(groups) || !groups.length || groups.some((g) => typeof g !== 'string')) return false;
    if (groups.includes('all')) return groups.length === 1;
    return (await prisma.memberTier.count({ where: { newApiGroup: { in: groups } } })) === groups.length;
  };

  function validatePricing(body, current = {}) {
    const type = body.type ?? current.type;
    const priceType = body.priceType ?? current.priceType;
    if (body.channels != null && (!Array.isArray(body.channels) ||
        body.channels.some(c => !c || [c.unitCost, c.outputCost, c.referenceCost].some(v => v != null && !validRate(v)))))
      return '渠道成本须为非负数，最多 4 位小数';
    if (priceType === 'per_token') {
      if (type !== 'llm') return '仅文本模型支持 Token 计费';
      const rates = {
        ...(current.priceType === 'per_token' && {
          price: String(current.price), outputPrice: String(current.outputPrice),
        }),
        ...body,
      };
      if (!validRate(rates.price) || !validRate(rates.outputPrice))
        return '请填写每百万 Token 的输入和输出售价，最多 4 位小数';
    } else if (type === 'llm' && (current.type !== 'llm' || current.priceType !== 'per_run' || priceType !== 'per_run')) {
      return '新增文本模型请按 Token 计费';
    } else if (body.outputPrice != null) return '仅按 Token 计费时可设置输出价';
  }

  const buildData = (body) => {
    const d = {};
    for (const k of ['modelKey', 'displayName', 'type', 'coverUrl', 'description', 'hotBadge']) {
      if (body[k] !== undefined) d[k] = body[k];
    }
    if (body.tags !== undefined) d.tags = Array.isArray(body.tags) ? body.tags : [];
    if (body.params !== undefined) d.params = body.params;
    if (body.reviewMode !== undefined) d.reviewMode = body.reviewMode;
    if (body.priceType !== undefined) d.priceType = body.priceType;
    if (typeof body.billReferenceVideo === 'boolean') d.billReferenceVideo = body.billReferenceVideo;
    if (body.referenceVideoPrice !== undefined) d.referenceVideoPrice = body.referenceVideoPrice;
    if (body.outputPrice !== undefined) d.outputPrice = body.outputPrice;
    if (body.price !== undefined) d.price = Number(body.price);
    if (body.status !== undefined) d.status = Number(body.status);
    if (body.visibleGroups !== undefined) d.visibleGroups = body.visibleGroups;
    if (body.isHot !== undefined) d.isHot = !!body.isHot;
    if (body.hotSort !== undefined) d.hotSort = Number(body.hotSort);
    return d;
  };

  app.post('/api/admin/models', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const body = req.body || {};
    if (body.reviewMode !== undefined && !['pre', 'post'].includes(body.reviewMode))
      return res.status(400).json({ code: 'BAD_REQUEST', message: '审核模式无效' });
    if (!(await validGroups(body.visibleGroups))) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: '请单选公开，或选择有效的会员等级' });
    }
    if (body.type === 'llm') body.priceType ??= 'per_token';
    const error = validatePricing(body);
    if (error) return res.status(400).json({ code: 'BAD_REQUEST', message: error });
    const rate = body.referenceVideoPrice;
    if (rate != null && (!['string', 'number'].includes(typeof rate) || !/^\d{1,6}(\.\d{1,4})?$/.test(String(rate)))) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: '参考视频单价须为非负数，最多 4 位小数' });
    }
    if (!body.modelKey || !body.displayName) return res.status(400).json({ code: 'BAD_REQUEST', message: '模型 ID 和显示名必填' });
    if (body.type && !MODEL_TYPES.includes(body.type)) return res.status(400).json({ code: 'BAD_REQUEST', message: '不支持的模型类型' });
    const bindings = parseBindings(body.channels) || [];
    const m = await prisma.model.create({
      data: { ...buildData({ type: 'video', ...body }), channels: bindings.length ? { create: bindings } : undefined },
      include: { channels: { include: { channel: true } } },
    });
    await writeAudit(req, 'model.create', 'model', m.id, { modelKey: m.modelKey });
    res.json({ code: 0, data: fmt(m) });
  });

  app.put('/api/admin/models/:id', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    const body = req.body || {};
    if (body.reviewMode !== undefined && !['pre', 'post'].includes(body.reviewMode))
      return res.status(400).json({ code: 'BAD_REQUEST', message: '审核模式无效' });
    if (!(await validGroups(body.visibleGroups))) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: '请单选公开，或选择有效的会员等级' });
    }
    const current = await prisma.model.findUnique({ where: { id } });
    if (!current) return res.status(404).json({ code: 'NOT_FOUND', message: '模型不存在' });
    const error = validatePricing(body, current);
    if (error) return res.status(400).json({ code: 'BAD_REQUEST', message: error });
    const rate = body.referenceVideoPrice;
    if (rate != null && (!['string', 'number'].includes(typeof rate) || !/^\d{1,6}(\.\d{1,4})?$/.test(String(rate)))) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: '参考视频单价须为非负数，最多 4 位小数' });
    }
    const data = buildData(body);
    const bindings = parseBindings(body.channels);
    // 绑定关系全量替换（先删后建）
    const m = await prisma.$transaction(async (tx) => {
      if (bindings !== undefined) {
        await tx.modelChannel.deleteMany({ where: { modelId: id } });
        if (bindings.length) await tx.modelChannel.createMany({ data: bindings.map((b) => ({ ...b, modelId: id })) });
      }
      return tx.model.update({
        where: { id },
        data,
        include: { channels: { include: { channel: true }, orderBy: { priority: 'asc' } } },
      });
    });
    await writeAudit(req, 'model.update', 'model', id, { modelKey: m.modelKey });
    res.json({ code: 0, data: fmt(m) });
  });

  // 热门位快捷设置
  app.patch('/api/admin/models/:id/hot', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    const { isHot, hotSort, hotBadge } = req.body || {};
    const data = {};
    if (isHot !== undefined) data.isHot = !!isHot;
    if (hotSort !== undefined) data.hotSort = Number(hotSort);
    if (hotBadge !== undefined) data.hotBadge = hotBadge;
    const m = await prisma.model.update({ where: { id }, data });
    await writeAudit(req, 'model.hot', 'model', id, { isHot: m.isHot, hotSort: m.hotSort });
    res.json({ code: 0, data: { id: m.id.toString(), isHot: m.isHot, hotSort: m.hotSort, hotBadge: m.hotBadge } });
  });

  app.delete('/api/admin/models/:id', auth, requireRole('superadmin'), async (req, res) => {
    const id = BigInt(req.params.id);
    await prisma.model.delete({ where: { id } });
    await writeAudit(req, 'model.delete', 'model', id, {});
    res.json({ code: 0, data: { ok: true } });
  });

  // ---------- 主站：模型广场（公开只读） ----------

}
