import { Router } from 'express';

const json = (value) =>
  JSON.parse(
    JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v))
  );
const send = (res, data) => res.json({ code: 0, data: json(data) });
const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,17}$/.test(id);
const taskFields = {
  id: true,
  modelKey: true,
  kind: true,
  status: true,
  channelId: true,
  userId: true,
  error: true,
  meta: true,
  createdAt: true,
  updatedAt: true,
};
const financeRoles = ['superadmin', 'finance'];
const bad = (res, message) =>
  res.status(400).json({ code: 'INVALID', message });

export default function registerOperations(app, { prisma, auth, requireRole }) {
  const router = Router();
  app.use('/api/admin/ops', auth, router);
  router.get('/overview', async (req, res) => {
    const since = new Date(Date.now() - 7 * 86400000);
    const where = { createdAt: { gte: since } };
    const [users, joined, states, popular] = await prisma.$transaction([
      prisma.user.count(),
      prisma.user.count({ where }),
      prisma.generationTask.groupBy({ by: ['status'], where, _count: true }),
      prisma.generationTask.groupBy({
        by: ['modelKey'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: 10,
      }),
    ]);
    const count = (list) =>
      states.reduce(
        (sum, r) => sum + (!list || list.includes(r.status) ? r._count : 0),
        0
      );
    const success = count(['completed', 'succeeded', 'success']);
    const failed = count(['failed', 'error', 'canceled', 'cancelled']);
    send(res, {
      users,
      joined,
      tasks: count(),
      success,
      failed,
      popular: popular.map((r) => ({ model: r.modelKey, total: r._count.id })),
    });
  });
  router.get('/user/:id', async (req, res) => {
    if (!validId(req.params.id)) return bad(res, '用户 ID 无效');
    const userId = BigInt(req.params.id);
    const tasks = await prisma.generationTask.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: taskFields,
    });
    if (!financeRoles.includes(req.admin.role)) return send(res, { tasks });
    const [sum, entries] = await prisma.$transaction([
      prisma.walletEntry.aggregate({
        where: { userId },
        _sum: { amount: true },
      }),
      prisma.walletEntry.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);
    send(res, { tasks, balance: sum._sum.amount ?? '0', entries });
  });
  router.get('/tasks', async (req, res) => {
    const {
      userId,
      modelKey,
      status,
      id,
      current = '1',
      pageSize = '20',
    } = req.query;
    if (
      (userId && !validId(userId)) ||
      !validId(current) ||
      !validId(pageSize) ||
      +pageSize > 100 ||
      +current > 100000
    )
      return bad(res, '查询条件无效');
    const where = {
      ...(userId && { userId: BigInt(userId) }),
      ...(id && { id: String(id) }),
      ...(status && { status: String(status) }),
      ...(modelKey && {
        modelKey: { contains: String(modelKey), mode: 'insensitive' },
      }),
    };
    const [total, rows] = await prisma.$transaction([
      prisma.generationTask.count({ where }),
      prisma.generationTask.findMany({
        where,
        select: taskFields,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (+current - 1) * +pageSize,
        take: +pageSize,
      }),
    ]);
    const channels = await prisma.channel.findMany({
      where: { id: { in: rows.map((r) => r.channelId).filter(Boolean) } },
      select: { id: true, name: true },
    });
    const names = new Map(channels.map((c) => [c.id, c.name]));
    send(res, {
      total,
      rows: rows.map((r) => ({
        ...r,
        channel: names.get(r.channelId) ?? r.channelId,
      })),
    });
  });
  for (const tier of [true, false]) {
    const path = tier ? '/tiers' : '/plans';
    const key = tier ? 'memberTier' : 'rechargePlan';
    const gate = tier
      ? requireRole('superadmin')
      : requireRole(...financeRoles);
    router.get(path, gate, async (_, res) =>
      send(
        res,
        await prisma[key].findMany({
          orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        })
      )
    );
    router.post(path, gate, async (req, res) => {
      const { id, name, sort, enabled, newApiGroup, discount, amount, bonus } =
        req.body ?? {};
      const decimal = (n) =>
        ['number', 'string'].includes(typeof n) &&
        /^\d{1,8}(\.\d{1,2})?$/.test(String(n));
      if (
        (id !== undefined && !validId(id)) ||
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 50 ||
        !Number.isInteger(sort) ||
        Math.abs(sort) > 99999 ||
        typeof enabled !== 'boolean'
      )
        return bad(res, '检查名称、状态和排序');
      const data = { name: name.trim(), sort, enabled };
      if (tier) {
        if (!decimal(discount) || +discount <= 0 || +discount > 1)
          return bad(res, '折扣系数应为 0.01 至 1');
        data.discount = discount;
        if (!id) {
          if (
            typeof newApiGroup !== 'string' ||
            newApiGroup === 'all' ||
            !/^[a-z][a-z0-9_-]{0,31}$/.test(newApiGroup)
          )
            return bad(res, '等级编码格式不正确');
          data.newApiGroup = newApiGroup;
        }
      } else {
        if (!decimal(amount) || +amount <= 0 || !decimal(bonus))
          return bad(res, '请检查充值与赠送金额');
        Object.assign(data, { amount, bonus });
      }
      const saved = await prisma.$transaction(async (tx) => {
        const where = id ? { id: BigInt(id) } : undefined;
        const before = id ? await tx[key].findUniqueOrThrow({ where }) : null;
        if (tier && !enabled && before?.newApiGroup === 'default') return null;
        const after = id
          ? await tx[key].update({ where, data })
          : await tx[key].create({ data });
        await tx.auditLog.create({
          data: {
            adminId: BigInt(req.admin.sub),
            ip: req.ip,
            action: `${key}.${id ? 'update' : 'create'}`,
            targetType: key,
            targetId: String(after.id),
            detail: json({ before, after }),
          },
        });
        return after;
      });
      if (!saved) return bad(res, '默认会员等级不能停用');
      send(res, saved);
    });
  }
  router.use((err, req, res, next) => {
    if (err.code === 'P2002') return bad(res, '名称或编码已存在');
    if (err.code === 'P2025') return bad(res, '记录已不存在');
    next(err);
  });
}
