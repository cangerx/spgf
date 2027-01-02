import { upstreamBase, upstreamHeaders } from './gateway.js';

const text = (value, max = 2000) => typeof value === 'string' ? value.trim().slice(0, max) : '';
function amount(value) {
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)) value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

// Standard New API ratios are USD per 500k input tokens. Never infer missing output rates.
function basePrice(item) {
  if (!item || item.price_unavailable) return {};
  if (item.billing_expr || item.billing_plugin_variants?.length || item.billing_mode === 'tiered_expr')
    return { basePrice: '动态计价，请查看上游' };
  const quota = amount(item.quota_type);
  const fixed = amount(item.model_price);
  if (quota === 1 && fixed != null) return { basePrice: `$${fixed} / 次` };
  const ratio = amount(item.model_ratio);
  if (quota !== 0 || ratio == null) return {};
  const completion = amount(item.completion_ratio);
  const input = ratio * 2;
  const output = completion == null ? null : Number((input * completion).toPrecision(15));
  if (!Number.isFinite(input) || (output != null && !Number.isFinite(output))) return {};
  return {
    tokenUsd: { input, output },
    basePrice: `每百万 Token 输入 $${input}${output == null ? '' : `，输出 $${output}`}`,
  };
}

async function pricing(base) {
  const options = { redirect: 'error', signal: AbortSignal.timeout(8000) };
  // 站点用户访问令牌仅发往明确配置的 HTTPS 地址，与渠道推理密钥分开。
  if (base.startsWith('https://') && base === process.env.NEWAPI_PRICING_BASE &&
      process.env.NEWAPI_PRICING_TOKEN && process.env.NEWAPI_PRICING_USER_ID) {
    options.headers = {
      Authorization: 'Bearer ' + process.env.NEWAPI_PRICING_TOKEN,
      'New-Api-User': process.env.NEWAPI_PRICING_USER_ID,
    };
  }
  try {
    const response = await fetch(base + '/api/pricing', options);
    if (!response.ok) {
      await response.body?.cancel();
      return { warning: `上游价格目录返回 HTTP ${response.status}` };
    }
    const body = await response.json();
    if (body.success !== false && Array.isArray(body.data)) return { items: body.data };
  } catch {
    // 上游可单独限制价格目录，仍可从模型列表导入。
  }
  return { warning: '无法获取上游价格目录' };
}

export async function modelCatalog(db, channel) {
  const base = upstreamBase(channel).replace(/\/v1$/, '');
  const response = await fetch(base + '/v1/models', {
    headers: upstreamHeaders(channel), redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { error: `上游模型列表返回 HTTP ${response.status}` };
  }
  const models = (await response.json()).data;
  if (!Array.isArray(models)) return { error: '上游模型列表格式异常' };
  const unique = new Map();
  for (const item of models) {
    if (typeof item?.id !== 'string' || !item.id.trim() || item.id.length > 255 ||
        item.id.includes('\0') || unique.has(item.id)) continue;
    unique.set(item.id, item);
  }
  const key = 'pricingSnapshot:' + channel.id;
  const [catalog, saved, existing] = await Promise.all([
    pricing(base),
    db.setting.findUnique({ where: { key } }),
    db.model.findMany({ where: { modelKey: { in: [...unique.keys()] } }, select: { modelKey: true } }),
  ]);
  const prices = new Map((catalog.items ?? []).map(p => [p?.model_name, p]));
  const known = new Set(existing.map(m => m.modelKey));
  const snapshot = saved?.value?.base === base ? saved.value : null;
  const cached = new Map((snapshot?.items ?? []).map(p => [p.modelKey, p]));
  const rows = [...unique].map(([modelKey, item]) => {
    const p = prices.get(modelKey);
    const old = catalog.warning ? cached.get(modelKey) : null;
    const endpoints = JSON.stringify(p?.supported_endpoint_types ?? item.supported_endpoint_types ?? []);
    const hint = `${item.type ?? ''} ${endpoints} ${modelKey}`;
    const type = old?.type ?? (/video|sora|veo|happywan|muse2|minimax-h3|seedance/i.test(hint) ? 'video'
      : /image|dall-e|flux|midjourney/i.test(hint) ? 'image'
      : /audio|tts|whisper/i.test(hint) ? 'audio' : 'llm');
    const tags = p?.tags ?? item.tags;
    const pricingInfo = basePrice(p);
    return {
      modelKey, displayName: text(item.display_name, 255) || modelKey,
      description: text(p?.description) || text(item.description) || old?.description || '',
      tags: (Array.isArray(tags) ? tags : text(tags).split(/[,，]/)).map(t => text(t, 50)).filter(Boolean).slice(0, 20),
      type, priceType: type === 'llm' ? 'per_token' : old?.priceType ?? 'per_run',
      basePrice: pricingInfo.basePrice ?? old?.basePrice ?? null,
      tokenUsd: pricingInfo.tokenUsd ?? null,
      snapshotDate: old ? snapshot.date : null,
      exists: known.has(modelKey),
    };
  });
  return { rows, warning: catalog.warning ?? null };
}
