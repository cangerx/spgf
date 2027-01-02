import { autoReview, enqueueReview } from './moderation.js';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { beijingDayStart } from './risk.js';
import { tokenAmount, tokenBudget, tokenUsage } from './token-pricing.js';
const D = Prisma.Decimal;
export function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { billing: true, status });
}
const sum = async (tx, userId) =>
  new D(
    (
      await tx.walletEntry.aggregate({
        where: { userId },
        _sum: { amount: true },
      })
    )._sum.amount ?? 0
  );
const total = (q, units) =>
  new D(q.price)
    .times(units)
    .times(q.discount)
    .toDecimalPlaces(4, D.ROUND_HALF_UP);
// 游客只读公开目录，登录用户使用启用的等级或普通分组。
export function modelAccess(user) {
  const tier = user?.memberTier?.enabled ? user.memberTier : null;
  const group = tier?.newApiGroup ?? 'default';
  return {
    group,
    groups: user ? ['all', group] : ['all'],
    discount: String(tier?.discount ?? 1),
  };
}

export function catalogPrice(model, discount) {
  // 保留折后单价全部精度，生成结算时才按整单舍入。
  const reference = model.type === 'video' && model.priceType === 'per_second' && model.billReferenceVideo;
  return {
    priceType: model.priceType,
    price: model.price.times(discount).toNumber(),
    listPrice: model.price.toNumber(),
    ...(model.priceType === 'per_token' && {
      outputPrice: model.outputPrice.times(discount).toNumber(),
      listOutputPrice: model.outputPrice.toNumber(),
    }),
    billReferenceVideo: reference,
    referenceVideoPrice: reference && model.referenceVideoPrice != null
      ? model.referenceVideoPrice.times(discount).toNumber()
      : null,
  };
}

function quantity(input) {
  check(
    ['number', 'string'].includes(typeof input) &&
      /^[1-9]\d{0,4}$/.test(String(input)),
    '数量或时长必须为正整数'
  );
  return Number(input);
}
function channelCost(binding, units, referenceUnits) {
  const reference = referenceUnits != null && binding.referenceCost != null;
  const rate = reference ? binding.referenceCost : binding.unitCost;
  return {
    channelName: binding.channel.name,
    costRate: rate?.toString() ?? null,
    outputCost: binding.outputCost?.toString() ?? null,
    costSource: reference ? 'reference_video' : 'standard',
    costUnits: reference ? referenceUnits : units,
  };
}

export async function switchChannel(db, task, binding, reason) {
  const { quote, meta } = task;
  const change = { fromId: String(task.channelId), from: quote.channelName, to: binding.channel.name, reason };
  // 先保存渠道，再发起下一次提交。只允许未受理的预占任务切换。
  return db.generationTask.update({
    where: { id: task.id, billingState: 'held', upstreamId: null, channelId: task.channelId },
    data: {
      channelId: binding.channelId,
      quote: { ...quote, ...channelCost(binding, quote.units, quote.referenceUnits) },
      meta: { ...meta, failovers: [...(meta.failovers ?? []), change] },
    },
  });
}

export async function reserve(db, req, model, bindings, kind, risk) {
  const userId = req.user.id,
    body = req.body,
    requestKey = req.get('Idempotency-Key');
  check(
    requestKey === undefined || /^[a-zA-Z0-9._:-]{1,100}$/.test(requestKey),
    '请求标识无效'
  );
  check(
    model.type === kind ||
      (kind === 'chat' && ['llm', 'text'].includes(model.type)),
    '模型与请求类型不匹配'
  );
  check(
    model.price.gte(0) &&
      (model.referenceVideoPrice == null || model.referenceVideoPrice.gte(0)) &&
      (model.priceType === 'per_run' ||
        (kind === 'chat' && model.priceType === 'per_token' && model.outputPrice?.gte(0)) ||
        (kind === 'video' && model.priceType === 'per_second') ||
        (kind === 'image' && model.priceType === 'per_image')),
    '模型计价配置无效'
  );
  const meta = { withRefs: !!req.files?.length };
  if (kind === 'video') {
    check(body.n === undefined || quantity(body.n) === 1, '视频仅支持单次提交');
    check(
      body.duration === undefined ||
        body.seconds === undefined ||
        quantity(body.duration) === quantity(body.seconds),
      '时长参数不一致'
    );
    if (
      model.priceType === 'per_second' ||
      body.seconds !== undefined ||
      body.duration !== undefined
    ) {
      meta.seconds = quantity(body.seconds ?? body.duration);
      const allowed = model.params?.durations;
      check(
        !Array.isArray(allowed) ||
          !allowed.length ||
          allowed.some((x) => Number(x) === meta.seconds),
        '不支持该时长'
      );
      if (body.seconds === undefined) body.seconds = meta.seconds;
      delete body.duration;
    }
    if (risk.maxVideoSeconds) {
      check(meta.seconds, '请填写视频时长');
      check(meta.seconds <= risk.maxVideoSeconds, `单任务视频时长不能超过 ${risk.maxVideoSeconds} 秒`);
    }
    meta.size = body.size ?? null;
  }
  if (kind === 'image') {
    meta.count = quantity(body.n === undefined ? 1 : body.n);
    body.n = meta.count;
    check(meta.count <= 100, '图片数量超限');
  }
  let units = model.priceType === 'per_run' ? 1 : meta.seconds ?? meta.count;
  const token = model.priceType === 'per_token';
  const budget = token && tokenBudget(body);
  if (token) {
    check(budget && !req.files?.length, '请使用 JSON 并填写有效的输出 Token 上限和数量');
    units = null;
  }
  let breakdown, referenceUnits;
  const [binding] = bindings;
  if (
    kind === 'video' &&
    model.priceType === 'per_second' &&
    (model.billReferenceVideo || bindings.some(b => b.referenceCost != null))
  ) {
    const { videoSeconds } = await import('./reference-video.js');
    const clips = await videoSeconds(db, req).catch(() => {
      check(
        false,
        '无法核实参考视频时长，请上传有效视频或使用平台素材链接',
        422
      );
    });
    const seconds = clips.reduce((sum, value) => sum.plus(value), new D(0));
    if (clips.length) referenceUnits = seconds.plus(meta.seconds).toString();
    if (clips.length && model.billReferenceVideo) {
      units = referenceUnits;
      breakdown = {
        generatedSeconds: meta.seconds,
        referenceSeconds: seconds.toString(),
        referenceClips: clips,
      };
      Object.assign(meta, breakdown, { withRefs: true, billedSeconds: units });
    }
  }
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: userId },
      include: { memberTier: true },
    });
    check(user?.status === 1, '账户不可用', 403);
    const { group, groups, discount } = modelAccess(user);
    check(
      groups.some((code) => model.visibleGroups.includes(code)),
      '当前等级不可用',
      403
    );
    if (requestKey) {
      const old = await tx.generationTask.findUnique({
        where: { userId_requestKey: { userId, requestKey } },
      });
      if (old)
        throw Object.assign(new Error('请求已处理'), {
          billing: true,
          status: 409,
          taskId: old.id,
        });
    }
    const createdAt = new Date();
    if (risk.dailyLimit) {
      const count = await tx.generationTask.count({
        where: {
          userId, createdAt: { gte: beijingDayStart(createdAt) },
          billingState: { in: ['held', 'settled', 'review'] },
        },
      });
      check(count < risk.dailyLimit, `已达到每日生成上限（${risk.dailyLimit} 次）`, 429);
    }
    if (risk.concurrentLimit) {
      const count = await tx.generationTask.count({ where: { userId, billingState: 'held' } });
      check(count < risk.concurrentLimit, `当前并发任务已达到上限（${risk.concurrentLimit} 个）`, 429);
    }
    const quote = {
      reviewMode: model.reviewMode,
      ...breakdown,
      ...(referenceUnits != null && { referenceUnits }),
      ...channelCost(binding, units, referenceUnits),
      price: (breakdown
        ? model.referenceVideoPrice ?? model.price
        : model.price
      ).toString(),
      priceSource:
        breakdown && model.referenceVideoPrice != null
          ? 'reference_video'
          : 'standard',
      ...(token && { budget, outputPrice: model.outputPrice.toString() }),
      priceType: model.priceType,
      units,
      group,
      discount,
    };
    check(
      new D(quote.discount).gt(0) && new D(quote.discount).lte(1),
      '会员折扣无效'
    );
    const reserved = token
      ? tokenAmount(quote.price, quote.outputPrice, budget, discount)
      : total(quote, units),
      balanceAfter = (await sum(tx, userId)).minus(reserved);
    check(balanceAfter.gte(0), '可用余额不足', 402);
    const task = await tx.generationTask.create({
      data: {
        id: `${kind}_${randomUUID()}`,
        userId,
        requestKey,
        modelKey: model.modelKey,
        modelId: model.id,
        channelId: binding.channelId,
        createdAt,
        kind,
        meta,
        quote,
        reserved,
        billingState: 'held',
      },
    });
    await tx.walletEntry.create({
      data: {
        userId,
        taskId: task.id,
        kind: 'hold',
        amount: reserved.negated(),
        balanceAfter,
        remark: `${model.modelKey} 预占`,
      },
    });
    return task;
  });
}
// 预占已经抵减可用余额。结算仅退还差额，不再次扣款。
export async function finish(db, id, state, patch = {}, reviewer, images = [], usage) {
  let review;
  const saved = await db.$transaction(async (tx) => {
    const where = { id };
    await tx.$queryRaw`SELECT id FROM generation_tasks WHERE id=${id} FOR UPDATE`;
    const task = await tx.generationTask.findUniqueOrThrow({ where });
    if (!task.billingState)
      return tx.generationTask.update({ where, data: patch });
    if (reviewer)
      check(task.billingState === 'review', '该任务不再待复核', 409);
    if (!['held', 'review'].includes(task.billingState)) return task;
    if (task.billingState === 'review' && state === 'held') return task;
    if (state === 'held' || state === 'review')
      return tx.generationTask.update({
        where,
        data: { ...patch, billingState: state },
      });
    const { userId, quote, reserved } = task;
    await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
    const ok = state === 'settled';
    const units =
      quote.priceType === 'per_image'
        ? Math.min(quote.units, patch.meta?.count ?? quote.units)
        : quote.units;
    const token = quote.priceType === 'per_token';
    const counts = token && ok ? tokenUsage(usage) : null;
    if (token && ok && !counts) {
      check(!reviewer, '请填写有效的输入和输出 Token 数量');
      return tx.generationTask.update({
        where, data: { billingState: 'review', status: 'unknown', error: '上游缺少有效的 Token 用量' },
      });
    }
    const charged = !ok ? new D(0) : counts
      ? tokenAmount(quote.price, quote.outputPrice, counts, quote.discount)
      : total(quote, units);
    if (counts) {
      patch = { ...patch, quote: { ...quote, ...counts }, error: null };
    }
    if (ok && ['image', 'video'].includes(task.kind)) {
      const url = patch.upstreamUrl ?? task.upstreamUrl;
      const items = task.kind === 'image' ? images : url ? [{ url }] : [];
      review = await enqueueReview(tx, task, items);
    }
    const amount = reserved.minus(charged);
    const balanceAfter = (await sum(tx, userId)).plus(amount);
    if (counts && amount.lt(0) && (!reviewer || balanceAfter.lt(0))) {
      check(!reviewer, '余额不足，无法结算超出预占的部分', 409);
      return tx.generationTask.update({
        where, data: { ...patch, billingState: 'review', status: 'unknown', error: 'Token 费用超出预占，请核对上游用量' },
      });
    }
    check(counts || amount.gte(0), '结算超出预占金额', 409);
    await tx.walletEntry.create({
      data: {
        userId,
        taskId: id,
        kind: ok ? 'settle' : 'release',
        amount,
        balanceAfter,
        adminId: reviewer?.adminId,
        remark: ok
          ? `${task.modelKey} 实扣 ${charged.toFixed()} 元`
          : `${task.modelKey} 解除预占`,
      },
    });
    if (reviewer)
      await tx.auditLog.create({
        data: {
          adminId: reviewer.adminId,
          ip: reviewer.ip,
          action: `billing.${state}`,
          targetType: 'generation',
          targetId: id,
          detail: { reason: reviewer.reason, ...counts, charged: String(charged) },
        },
      });
    return tx.generationTask.update({
      where,
      data: {
        status: ok ? 'completed' : 'failed',
        ...patch,
        billingState: state,
        charged,
        settledAt: new Date(),
        estimatedCost:
          counts
            ? quote.costRate != null && quote.outputCost != null
              ? tokenAmount(quote.costRate, quote.outputCost, counts)
              : null
          : ok && quote.costRate != null
            ? new D(quote.costRate)
                .times(
                  quote.priceType === 'per_image' ? units : quote.costUnits
                )
                .toDecimalPlaces(4, D.ROUND_HALF_UP)
            : null,
      },
    });
  });
  if (review) {
    void autoReview(db, review).catch(() => console.error('机审结果保存失败', id));
  }
  return saved;
}
