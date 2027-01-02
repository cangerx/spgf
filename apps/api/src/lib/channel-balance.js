import { Prisma } from '@prisma/client';
import { upstreamBase, upstreamKey } from './gateway.js';

export const intervals = [0, 5, 15, 30, 60];

// New API 的 quota_per_unit 是每美元点数。只在展示与设置阈值时换算。
const defaultRate = 500000;
async function fetchRate(base) {
  try {
    const response = await fetch(base + '/api/status', {
      redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const body = await response.json();
    const rate = body?.data?.quota_per_unit;
    return body?.success !== false && Number.isSafeInteger(rate) && rate > 0 ? rate : null;
  } catch {
    return null;
  }
}

export function balancePolicy({ minutes, threshold, thresholdUsd }) {
  if (!intervals.includes(minutes)) return null;
  // 兼容旧客户端的点数阈值，新设置直接以美元保存。
  if (thresholdUsd === undefined) {
    if (threshold !== null && (!Number.isSafeInteger(threshold) || threshold < 0)) return null;
    return { minutes, threshold: threshold == null ? null : BigInt(threshold), thresholdUsd: null };
  }
  if (threshold !== undefined || (thresholdUsd !== null &&
      (!Number.isFinite(thresholdUsd) || thresholdUsd < 0 || thresholdUsd > 9999999999 ||
       new Prisma.Decimal(thresholdUsd).decimalPlaces() > 6))) return null;
  return { minutes, thresholdUsd, threshold: null };
}

function parseUsage(body) {
  const data = body?.data;
  const account = data?.user_quota;
  const expires = data?.expires_at ?? 0;
  if (body?.success === false || body?.code === false ||
      (body?.code != null && ![true, 0, 200].includes(body.code)) ||
      typeof data?.unlimited_quota !== 'boolean' ||
      !Number.isSafeInteger(data.total_available) ||
      !Number.isSafeInteger(data.total_used) ||
      (account != null && (!Number.isSafeInteger(account.total_available) ||
        !Number.isSafeInteger(account.total_used))) ||
      !Number.isSafeInteger(expires) || expires < -1 || expires > 253402300799)
    return { error: '上游未返回有效的 New API 额度数据' };
  return {
    error: null,
    snapshot: {
      token: data.unlimited_quota ? null : data.total_available,
      used: data.total_used,
      unlimited: data.unlimited_quota,
      account: account?.total_available ?? null,
      accountUsed: account?.total_used ?? null,
      expiresAt: expires > 0 ? new Date(expires * 1000).toISOString() : null,
    },
  };
}

async function queryUsage(channel) {
  const key = upstreamKey(channel);
  if (!key) return { error: '渠道密钥缺失或不可用' };
  const signal = AbortSignal.timeout(12000);
  try {
    const base = upstreamBase(channel).replace(/\/v1$/, '');
    const response = await fetch(base + '/api/usage/token/', {
      headers: { Authorization: `Bearer ${key}` }, signal, redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { error: `上游返回 HTTP ${response.status}` };
    }
    const usage = parseUsage(await response.json());
    if (usage.snapshot) usage.snapshot.quotaPerUsd = await fetchRate(base);
    return usage;
  } catch (e) {
    return { error: signal.aborted ? '查询超时' :
      e instanceof SyntaxError ? '上游响应格式异常' : '无法连接上游' };
  }
}

export function balanceView({ id, name, status, balance }) {
  const { minutes = 0, threshold, checkedAt, successAt, error, snapshot } = balance ?? {};
  const limit = threshold == null ? null : Number(threshold);
  const rate = snapshot?.quotaPerUsd ?? defaultRate;
  const dollars = value => value == null ? null : new Prisma.Decimal(value).div(rate).toNumber();
  const usd = {
    token: dollars(snapshot?.token), used: dollars(snapshot?.used),
    account: dollars(snapshot?.account), accountUsed: dollars(snapshot?.accountUsed),
    threshold: balance?.thresholdUsd?.toNumber() ?? dollars(limit), defaultRate: !snapshot?.quotaPerUsd,
  };
  const low = [];
  const cutoff = balance?.thresholdUsd?.times(rate).floor().toNumber() ?? limit;
  if (snapshot && cutoff != null) {
    if (snapshot.token != null && snapshot.token <= cutoff) low.push('令牌');
    if (snapshot.account != null && snapshot.account <= cutoff) low.push('账户');
  }
  return {
    id: String(id), name, status, minutes, threshold: limit, low, usd,
    checkedAt: checkedAt ?? null, successAt: successAt ?? null,
    error: error ?? null, snapshot: snapshot ?? null,
    expired: !!snapshot?.expiresAt && Date.parse(snapshot.expiresAt) <= Date.now(),
  };
}

export async function refreshBalance(db, channel, automatic = false) {
  const checkedAt = new Date();
  const result = await queryUsage(channel);
  const patch = { checkedAt, ...result, ...(result.snapshot && { successAt: checkedAt }) };
  return db.$transaction(async tx => {
    // 网络请求不占用数据库连接。保存前确认渠道及凭据仍与发起请求时一致。
    const id = channel.id;
    await tx.$queryRaw`SELECT id FROM channels WHERE id = ${id} FOR UPDATE`;
    const current = await tx.channel.findUnique({ where: { id }, include: { balance: true } });
    if (!current || current.status !== 1 || current.type !== 'newapi' ||
        current.baseUrl !== channel.baseUrl || current.apiKeyEnc !== channel.apiKeyEnc ||
        (automatic && !current.balance?.minutes)) return null;
    if (current.balance?.checkedAt >= checkedAt) return balanceView(current);
    if (patch.snapshot && !patch.snapshot.quotaPerUsd && current.balance?.snapshot?.quotaPerUsd)
      patch.snapshot.quotaPerUsd = current.balance.snapshot.quotaPerUsd;
    const balance = await tx.channelBalance.upsert({
      where: { channelId: id }, create: { channelId: id, ...patch }, update: patch,
    });
    return balanceView({ ...current, balance });
  });
}

export async function monitorBalances(db, now = new Date()) {
  const due = {
    minutes: { gt: 0 },
    OR: [{ checkedAt: null }, ...intervals.slice(1).map(minutes => ({
      minutes, checkedAt: { lte: new Date(+now - minutes * 60000) },
    }))],
  };
  const where = { type: 'newapi', status: 1, balance: { is: due } };
  const candidates = await db.channel.findMany({
    where, select: { id: true }, orderBy: { balance: { checkedAt: { sort: 'asc', nulls: 'first' } } }, take: 40,
  });
  for (let i = 0; i < candidates.length; i += 4) {
    const ids = candidates.slice(i, i + 4).map(c => c.id);
    const rows = await db.channel.findMany({ where: { ...where, id: { in: ids } } });
    await Promise.all(rows.map(c => refreshBalance(db, c, true)));
  }
}
