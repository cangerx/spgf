import { Router } from 'express';
import { reconcile, reconciliationKey, yesterday } from '../lib/monitor-jobs.js';
import { Prisma } from '@prisma/client';

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const validId = (value) => /^[1-9]\d{0,17}$/.test(value);
const identity = { id: true, username: true, nickname: true, status: true };
const reply = (res, data) =>
  res.json({
    code: 0,
    data: JSON.parse(
      JSON.stringify(data, (_, v) => (typeof v === 'bigint' ? String(v) : v))
    ),
  });

export async function postEntry(
  tx,
  { userId, amount, receipt, reversalOf, remark },
  adminId,
  ip
) {
  check(
    typeof remark === 'string' && remark.trim() && remark.length <= 200,
    '请填写备注，最多 200 字'
  );
  check(validId(userId), '用户编号无效');
  const uid = BigInt(userId);
  // 同一用户的调账串行执行，余额由已提交的流水汇总，不依赖客户端传入的值。
  const [user] =
    await tx.$queryRaw`SELECT status FROM users WHERE id = ${uid} FOR UPDATE`;
  check(user, '用户不存在', 404);
  let delta,
    voucher = null;
  if (reversalOf !== undefined) {
    check(
      typeof reversalOf === 'string' && reversalOf.length === 36,
      '原单号无效'
    );
    const original = await tx.walletEntry.findFirst({
      where: { id: reversalOf, userId: uid, kind: 'manual' },
      include: { reversal: true },
    });
    check(original && !original.reversal, '原单不存在或已冲正', 409);
    delta = original.amount.negated();
  } else {
    check(user.status === 1, '封禁账户不可充值', 409);
    check(
      typeof receipt === 'string' && /^[\w.-]{4,64}$/.test(receipt.trim()),
      '凭证号需为 4–64 位字母、数字、点、横线或下划线'
    );
    voucher = receipt.trim().toUpperCase();
    check(
      typeof amount === 'string' &&
        /^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(amount),
      '金额格式错误'
    );
    delta = new Prisma.Decimal(amount);
    check(delta.gt(0), '金额必须大于零');
  }
  const sum = await tx.walletEntry.aggregate({
    where: { userId: uid },
    _sum: { amount: true },
  });
  const balanceAfter = delta.plus(sum._sum.amount ?? 0);
  check(balanceAfter.gte(0), '可用余额不足，无法冲正', 409);
  const kind = reversalOf ? 'reverse' : 'manual';
  const entry = await tx.walletEntry.create({
    data: {
      userId: uid,
      adminId,
      amount: delta,
      balanceAfter,
      kind,
      receipt: voucher,
      reversalOf,
      remark: remark.trim(),
      createdAt: new Date(),
    },
  });
  await tx.auditLog.create({
    data: {
      adminId,
      ip,
      action: `wallet.${kind}`,
      targetId: entry.id,
      targetType: 'wallet',
      detail: {
        userId: String(uid),
        amount: delta.toFixed(4),
        receipt: voucher,
        reversalOf: reversalOf ?? null,
        remark: entry.remark,
      },
    },
  });
  return entry;
}

export default function finance(app, { prisma, auth, requireRole, writeAudit }) {
  const router = Router();
  app.use(
    '/api/admin/finance',
    auth,
    requireRole('superadmin', 'finance'),
    router
  );
  router.get('/reconciliations', async (_req, res) => {
    const [setting, rows] = await Promise.all([
      prisma.setting.findUnique({ where: { key: reconciliationKey } }),
      prisma.dailyReconciliation.findMany({ orderBy: { day: 'desc' }, take: 30 }),
    ]);
    reply(res, { enabled: setting?.value === true, yesterday: yesterday(), rows });
  });
  router.put('/reconciliations', async (req, res) => {
    const enabled = req.body?.enabled;
    check(typeof enabled === 'boolean', '请指定是否开启每日对账');
    await prisma.setting.upsert({
      where: { key: reconciliationKey }, create: { key: reconciliationKey, value: enabled },
      update: { value: enabled },
    });
    await writeAudit(req, 'finance.reconciliation.schedule', 'settings', reconciliationKey, { enabled });
    reply(res, { enabled });
  });
  router.post('/reconciliations', async (req, res) => {
    const day = req.body?.day;
    check(typeof day === 'string' && day <= yesterday(), '只能对已结束的自然日进行核对');
    const row = await reconcile(prisma, day, false);
    await writeAudit(req, 'finance.reconciliation.run', 'reconciliation', day, { channels: row.channels.length });
    reply(res, row);
  });
  router.get('/report', async (req, res) => {
    const { financeReport } = await import('../lib/finance-report.js');
    reply(res, await financeReport(prisma, req.query));
  });
  router.get('/:view', async (req, res) => {
    const {
      current = '1',
      pageSize = '20',
      userId,
      receipt,
      keyword,
    } = req.query;
    check(
      validId(current) &&
        +current <= 100000 &&
        validId(pageSize) &&
        +pageSize <= 100,
      '分页参数无效'
    );
    const page = { skip: (+current - 1) * +pageSize, take: +pageSize };
    check(!userId || validId(userId), '用户编号无效');
    if (req.params.view === 'accounts') {
      const where = keyword
        ? {
            OR: [
              ...(validId(keyword) ? [{ id: BigInt(keyword) }] : []),
              ...['username', 'nickname', 'phone', 'email'].map((key) => ({
                [key]: { contains: String(keyword) },
              })),
            ],
          }
        : {};
      const [total, users] = await prisma.$transaction([
        prisma.user.count({ where }),
        prisma.user.findMany({
          ...page,
          where,
          select: identity,
          orderBy: { id: 'desc' },
        }),
      ]);
      const sums = await prisma.walletEntry.groupBy({
        by: ['userId'],
        where: { userId: { in: users.map((u) => u.id) } },
        _sum: { amount: true },
      });
      return reply(res, {
        total,
        rows: users.map((u) => ({
          ...u,
          balance: sums.find((s) => s.userId === u.id)?._sum.amount ?? '0',
        })),
      });
    }
    if (req.params.view === 'usage') {
      const { taskId, billingState, modelKey } = req.query;
      const where = {
        billingState: billingState ? String(billingState) : { not: null },
        ...(taskId && { id: String(taskId) }),
        ...(userId && { userId: BigInt(userId) }),
        ...(modelKey && { modelKey: String(modelKey) }),
      };
      const [total, rows] = await prisma.$transaction([
        prisma.generationTask.count({ where }),
        prisma.generationTask.findMany({
          where,
          ...page,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            userId: true,
            modelKey: true,
            billingState: true,
            quote: true,
            reserved: true,
            charged: true,
            estimatedCost: true,
            settledAt: true,
            channelId: true,
            createdAt: true,
            upstreamId: true,
            error: true,
          },
        }),
      ]);
      return reply(res, {
        total,
        rows: rows.map((r) => ({
          ...r,
          gross:
            r.estimatedCost == null ? null : r.charged.minus(r.estimatedCost),
        })),
      });
    }
    check(['orders', 'ledger'].includes(req.params.view), '列表不存在', 404);
    const where = {
      ...(userId ? { userId: BigInt(userId) } : {}),
      ...(req.params.view === 'orders' ? { kind: 'manual' } : {}),
      ...(req.query.taskId ? { taskId: String(req.query.taskId) } : {}),
      ...(receipt ? { receipt: String(receipt).trim().toUpperCase() } : {}),
    };
    const [total, rows] = await prisma.$transaction([
      prisma.walletEntry.count({ where }),
      prisma.walletEntry.findMany({
        where,
        ...page,
        include: {
          user: { select: identity },
          reversal: { select: { id: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    reply(res, { total, rows });
  });
  router.post('/review', async (req, res) => {
    const { id, state, reason } = req.body ?? {};
    check(
      typeof id === 'string' &&
        ['settled', 'released'].includes(state) &&
        typeof reason === 'string' &&
        reason.trim().length >= 2 &&
        reason.length <= 200,
      '请填写复核原因'
    );
    const { finish } = await import('../lib/billing.js');
    const task = await finish(
      prisma,
      id,
      state,
      {},
      { adminId: BigInt(req.admin.sub), ip: req.ip, reason: reason.trim() },
      [],
      { input_tokens: req.body.inputTokens, output_tokens: req.body.outputTokens }
    );
    reply(res, { id: task.id, billingState: task.billingState });
  });
  router.post('/entries', async (req, res) => {
    const entry = await prisma.$transaction((tx) =>
      postEntry(tx, req.body ?? {}, BigInt(req.admin.sub), req.ip)
    );
    reply(res, entry);
  });
  router.use((err, req, res, next) => {
    if (err.code === 'P2002')
      return res
        .status(409)
        .json({ code: 'DUPLICATE', message: '凭证已入账或原单已冲正' });
    if (err.status)
      return res
        .status(err.status)
        .json({ code: 'INVALID', message: err.message });
    console.error('finance', err.code ?? err.name);
    res
      .status(500)
      .json({ code: 'INTERNAL', message: '操作异常，请先核对流水' });
  });
}
