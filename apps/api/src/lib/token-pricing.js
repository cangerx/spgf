import { Prisma } from '@prisma/client';

export const validRate = (v) =>
  ['number', 'string'].includes(typeof v) && /^\d{1,6}(\.\d{1,4})?$/.test(String(v));

export function tokenAmount(inputPrice, outputPrice, usage, discount = 1) {
  return new Prisma.Decimal(inputPrice).times(usage.inputTokens)
    .plus(new Prisma.Decimal(outputPrice).times(usage.outputTokens))
    .times(discount).div(1000000);
}

const count = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 1000000000;
export function tokenUsage(usage) {
  const inputTokens = usage?.prompt_tokens ?? usage?.input_tokens;
  const outputTokens = usage?.completion_tokens ?? usage?.output_tokens;
  if (!count(inputTokens) || !count(outputTokens) || inputTokens + outputTokens === 0 ||
      (usage.total_tokens != null && usage.total_tokens !== inputTokens + outputTokens)) return null;
  return { inputTokens, outputTokens };
}

// 只用于冻结余额。序列化字节数预留输入开销，最终账单必须来自上游 usage。
export function tokenBudget(body) {
  const limit = body.max_completion_tokens ?? body.max_tokens ?? 4096;
  const copies = body.n ?? 1;
  if (!count(limit) || !limit || !count(copies) || !copies || !count(limit * copies) ||
      (body.max_completion_tokens != null && body.max_tokens != null) ||
      (body.stream != null && typeof body.stream !== 'boolean')) return null;
  if (body.max_completion_tokens == null) body.max_tokens = limit;
  if (body.stream) body.stream_options = { ...body.stream_options, include_usage: true };
  return {
    inputTokens: Buffer.byteLength(JSON.stringify(body)) + 64,
    outputTokens: limit * copies,
  };
}
