import { modelCatalog } from '../lib/model-catalog.js';
import { validRate } from '../lib/token-pricing.js';

const rules = {
  video: ['per_run', 'per_second'], image: ['per_run', 'per_image'],
  llm: ['per_token'], audio: ['per_run'],
};

function validCosts(item) {
  if (item.unitCost == null && item.outputCost == null) return true;
  return item.type === 'llm' && validRate(item.unitCost) && validRate(item.outputCost);
}

export default function registerModelImport(app, prisma) {
  // /api/admin/models 已统一校验超级管理员或运营权限。
  app.post('/api/admin/models/upstream', async (req, res) => {
    const { channelId, items } = req.body ?? {};
    const fail = (message, status = 400) => res.status(status).json({ message });
    if (typeof channelId !== 'string' || !/^[1-9]\d{0,17}$/.test(channelId)) return fail('请选择渠道');
    if (items !== undefined && (!Array.isArray(items) || !items.length || items.length > 100 ||
        items.some(i => !i || typeof i.modelKey !== 'string' || !Object.hasOwn(rules, i.type) ||
          !rules[i.type].includes(i.priceType) || typeof i.price !== 'number' ||
          !validRate(i.price) || !validCosts(i) || (i.type === 'llm' && !validRate(i.outputPrice))) ||
        new Set(items.map(i => i.modelKey)).size !== items.length))
      return fail('请选择 1 至 100 个不同模型，并核对售价和成本。文本成本需同时填写输入和输出，或都留空');
    const channel = await prisma.channel.findFirst({
      where: { id: BigInt(channelId), status: 1, type: 'newapi' },
    });
    if (!channel) return fail('请选择已启用的 New API 渠道');
    let catalog;
    try {
      catalog = await modelCatalog(prisma, channel);
    } catch {
      return fail('拉取模型失败，请检查渠道连接和上游返回格式', 502);
    }
    if (catalog.error) return fail(catalog.error, 502);
    if (!items) return res.json({ code: 0, data: catalog });
    const rows = new Map(catalog.rows.map(r => [r.modelKey, r]));
    if (items.some(i => !rows.has(i.modelKey) || rows.get(i.modelKey).exists))
      return fail('模型已存在或上游列表有变化，请重新拉取', 409);
    try {
      await prisma.$transaction(async tx => {
        const [active] = await tx.$queryRaw`SELECT id FROM channels WHERE id=${channel.id}
          AND status=1 AND type='newapi' AND "baseUrl"=${channel.baseUrl} FOR SHARE`;
        if (!active) throw Object.assign(Error(), { code: 'CHANNEL_CHANGED' });
        for (const { modelKey, type, priceType, price, outputPrice, unitCost, outputCost } of items) {
          const { displayName, description, tags } = rows.get(modelKey);
          await tx.model.create({ data: {
            modelKey, displayName, description, tags, type, priceType, price,
            ...(type === 'llm' && { outputPrice }),
            status: 0, billReferenceVideo: false,
            channels: { create: {
              channelId: channel.id,
              protocolScript: type === 'llm' ? 'openai-chat' : 'openai-video-json',
              ...(type === 'llm' && { unitCost, outputCost }),
            } },
          } });
        }
        await tx.auditLog.create({ data: {
          adminId: BigInt(req.admin.sub), ip: req.ip, action: 'model.import',
          targetType: 'channel', targetId: channelId,
          detail: { models: items.map(({ modelKey, price, priceType, outputPrice, unitCost, outputCost }) =>
            ({ modelKey, price, priceType, outputPrice, unitCost, outputCost })) },
        } });
      });
    } catch (e) {
      if (['P2002', 'CHANNEL_CHANGED'].includes(e.code)) return fail('模型或渠道已变更，请重新拉取', 409);
      throw e;
    }
    res.json({ code: 0, data: { count: items.length } });
  });
}
