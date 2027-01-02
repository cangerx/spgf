import { Prisma } from '@prisma/client';
import {
  epaySign,
  epayVerify,
  submitParams,
  uniqueOrderId,
} from '../lib/epay.js';
import { encryptSecret, decryptSecret, maskKey } from '../lib/secrets.js';
const D = Prisma.Decimal;
const fail = (res, message, status = 400) =>
  res.status(status).json({ code: 'PAYMENT_ERROR', message });
const validId = (v) => typeof v === 'string' && /^[1-9]\d{0,17}$/.test(v);
const plain = (v) =>
  JSON.parse(
    JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x))
  );
function scalar(input) {
  const out = Object.create(null);
  for (const [k, v] of Object.entries(input ?? {})) {
    if (/^[\w.-]{1,64}$/.test(k) && ['string', 'number'].includes(typeof v))
      out[k] = String(v);
  }
  return out;
}
function safeGateway(url) {
  try {
    const u = new URL(url);
    return ['https:', 'http:'].includes(u.protocol);
  } catch {
    return false;
  }
}
export async function creditOrder(db, order, tradeNo) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_orders WHERE id=${order.id} FOR UPDATE`;
    const current = await tx.paymentOrder.findUnique({
      where: { id: order.id },
    });
    if (!current || current.status !== 'pending') return current;
    await tx.$queryRaw`SELECT id FROM users WHERE id=${current.userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: current.userId } });
    if (!user || user.status !== 1)
      throw Object.assign(Error('用户不可用'), { status: 403 });
    const sum = await tx.walletEntry.aggregate({
      where: { userId: current.userId },
      _sum: { amount: true },
    });
    let balance = new D(sum._sum.amount ?? 0);
    const main = await tx.walletEntry.create({
      data: {
        userId: current.userId,
        taskId: null,
        kind: 'epay',
        receipt: current.id,
        amount: current.amount,
        balanceAfter: balance.plus(current.amount),
        remark: `易支付充值 ${current.planName}`,
      },
    });
    balance = balance.plus(current.amount);
    if (current.bonus.gt(0)) {
      await tx.walletEntry.create({
        data: {
          userId: current.userId,
          kind: 'epay_bonus',
          receipt: `${current.id}:bonus`,
          amount: current.bonus,
          balanceAfter: balance.plus(current.bonus),
          remark: `充值赠送 ${current.planName}`,
        },
      });
      balance = balance.plus(current.bonus);
    }
    return tx.paymentOrder.update({
      where: { id: current.id },
      data: {
        status: 'paid',
        tradeNo: tradeNo ?? null,
        notifyAt: new Date(),
        entryId: main.id,
      },
    });
  });
}
async function configOf(db) {
  return (
    (await db.paymentConfig.findUnique({ where: { id: 1 } })) ?? {
      id: 1,
      provider: 'epay',
      gatewayUrl: 'https://xrpay.xymzf.cn',
      pid: null,
      keyEnc: null,
      notifyUrl: null,
      returnUrl: null,
      enabled: false,
    }
  );
}
async function activeKey(cfg) {
  return cfg.keyEnc ? decryptSecret(cfg.keyEnc) : null;
}
export default function registerPayments(
  app,
  { prisma, auth, requireRole, userAuth, writeAudit }
) {
  const baseOf = (req) =>
    (
      process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`
    ).replace(/\/+$/, '');
  // 易支付通常只接受 IPv4 客户端 IP，无法归一时不传。
  const clientIpOf = (req) => {
    const ip = String(req.ip || '');
    if (!ip.includes(':')) return ip;
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? mapped[1] : undefined;
  };
  function pagination(query) {
    const { current = '1', pageSize = '20' } = query;
    if (
      ![current, pageSize].every(
        (v) => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)
      ) ||
      +pageSize > 100
    )
      return null;
    return {
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (+current - 1) * +pageSize,
      take: +pageSize,
    };
  }

  // 同一快照内汇总余额与流水。只返回用户可见的任务信息。
  app.get('/v1/wallet', userAuth, async (req, res) => {
    const page = pagination(req.query);
    if (!page) return fail(res, '分页参数无效');
    const where = { userId: req.user.id };
    const [summary, total, rows, plans] = await prisma.$transaction([
      prisma.walletEntry.aggregate({ where, _sum: { amount: true } }),
      prisma.walletEntry.count({ where }),
      prisma.walletEntry.findMany({
        where,
        ...page,
        select: {
          id: true, kind: true, amount: true, balanceAfter: true, createdAt: true,
          task: { select: { id: true, modelKey: true, charged: true, billingState: true } },
        },
      }),
      prisma.rechargePlan.findMany({
        where: { enabled: true },
        orderBy: [{ sort: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, amount: true, bonus: true },
      }),
    ], { isolationLevel: 'RepeatableRead' });
    res.set('Cache-Control', 'no-store').json({
      code: 0,
      data: plain({ balance: String(summary._sum.amount ?? 0), total, rows, plans }),
    });
  });
  // ---------------- 主站充值 ----------------
  app.get('/v1/payments/config', async (_, res) => {
    const cfg = await configOf(prisma);
    res.json({
      code: 0,
      data: {
        enabled: cfg.enabled && !!cfg.pid && !!cfg.keyEnc,
        provider: cfg.provider,
        payTypes: ['alipay', 'wxpay'],
      },
    });
  });
  app.post('/v1/payments/orders', userAuth, async (req, res) => {
    const cfg = await configOf(prisma),
      key = await activeKey(cfg);
    if (!cfg.enabled || !cfg.pid || !key)
      return fail(res, '在线支付暂未开放', 503);
    const { planId, type = 'alipay', amount } = req.body ?? {};
    if (!['alipay', 'wxpay'].includes(type))
      return fail(res, '不支持的支付方式');
    let charge = new D(0),
      bonus = new D(0),
      name = '账户充值',
      validPlanId = null;
    if (planId !== undefined) {
      if (!validId(String(planId))) return fail(res, '套餐无效');
      const plan = await prisma.rechargePlan.findUnique({
        where: { id: BigInt(planId) },
      });
      if (!plan?.enabled) return fail(res, '套餐不存在或已停用');
      charge = plan.amount;
      bonus = plan.bonus;
      name = plan.name;
      validPlanId = plan.id;
    } else {
      if (
        !['string', 'number'].includes(typeof amount) ||
        !/^\d{1,6}(\.\d{1,2})?$/.test(String(amount)) ||
        new D(amount).lt('0.01')
      )
        return fail(res, '充值金额须为 0.01 至 999999.99 元');
      charge = new D(amount);
    }
    const gateway = cfg.gatewayUrl.replace(/\/+$/, '');
    if (!safeGateway(gateway)) return fail(res, '支付网关地址无效', 500);
    const origin = baseOf(req),
      id = uniqueOrderId();
    const params = submitParams({
      pid: cfg.pid,
      key,
      outTradeNo: id,
      amount: charge.toFixed(2),
      name,
      notifyUrl: cfg.notifyUrl || `${origin}/v1/payments/notify`,
      returnUrl: cfg.returnUrl || `${origin}/v1/payments/return`,
      type,
      sitename: process.env.SITE_NAME || '视频工坊',
      clientip: clientIpOf(req),
      param: String(req.user.id),
    });
    const order = await prisma.paymentOrder.create({
      data: {
        id,
        userId: req.user.id,
        planId: validPlanId,
        planName: name,
        amount: charge,
        bonus,
        type,
      },
    });
    const query = new URLSearchParams(params).toString();
    res.json({
      code: 0,
      data: {
        order: plain(order),
        submit: {
          action: `${gateway}/xpay/epay/submit.php`,
          method: 'POST',
          params,
          payUrl: `${gateway}/xpay/epay/submit.php?${query}`,
        },
      },
    });
  });
  app.get('/v1/payments/orders', userAuth, async (req, res) => {
    const page = pagination(req.query);
    if (!page) return fail(res, '分页参数无效');
    const where = { userId: req.user.id };
    const [total, rows] = await prisma.$transaction([
      prisma.paymentOrder.count({ where }),
      prisma.paymentOrder.findMany({
        where,
        ...page,
      }),
    ]);
    res.json({ code: 0, data: { total, rows: plain(rows) } });
  });
  app.get('/v1/payments/orders/:id', userAuth, async (req, res) => {
    const order = await prisma.paymentOrder.findFirst({
      where: { id: req.params.id, userId: req.user.id },
    });
    if (!order) return fail(res, '订单不存在', 404);
    res.json({ code: 0, data: plain(order) });
  });
  // 易支付异步通知（GET/POST 均支持，验签后返回纯文本 success）
  const notify = async (req, res) => {
    const cfg = await configOf(prisma),
      key = await activeKey(cfg),
      data = scalar({ ...req.query, ...req.body });
    if (!key || !epayVerify(data, key)) {
      console.warn('payment notify: bad signature', data.out_trade_no ?? '');
      return res.type('text/plain').send('fail');
    }
    if (data.pid !== cfg.pid || data.trade_status !== 'TRADE_SUCCESS') {
      console.warn(
        'payment notify: ignored',
        data.out_trade_no,
        data.trade_status
      );
      return res.type('text/plain').send('success');
    }
    const order = await prisma.paymentOrder.findUnique({
      where: { id: data.out_trade_no },
    });
    if (!order || !new D(data.money ?? 0).eq(order.amount)) {
      console.warn(
        'payment notify: order/money mismatch',
        data.out_trade_no,
        data.money
      );
      return res.type('text/plain').send('success');
    }
    try {
      await creditOrder(prisma, order, data.trade_no);
    } catch (e) {
      console.error('payment notify', e.message);
      return res.type('text/plain').send('fail');
    }
    res.type('text/plain').send('success');
  };
  app.all('/v1/payments/notify', notify);
  app.get('/v1/payments/return', async (req, res) => {
    const cfg = await configOf(prisma),
      key = await activeKey(cfg),
      data = scalar(req.query);
    const ok =
      !!key &&
      epayVerify(data, key) &&
      data.pid === cfg.pid &&
      data.trade_status === 'TRADE_SUCCESS';
    // 后台可直接配置主站地址，也可能指向本回调，避免重复跳转。
    const wallet = new URL('/wallet', process.env.WEB_BASE_URL || baseOf(req));
    const target = cfg.returnUrl && !new URL(cfg.returnUrl).pathname.replace(/\/+$/, '').endsWith('/v1/payments/return')
      ? cfg.returnUrl : wallet;
    try {
      const u = new URL(target);
      u.searchParams.set('out_trade_no', data.out_trade_no || '');
      u.searchParams.set('status', ok ? 'paid' : 'pending');
      return res.redirect(u.toString());
    } catch {
      return res.redirect(baseOf(req));
    }
  });
  // ---------------- 后台支付设置与订单 ----------------
  app.get(
    '/api/admin/payments/config',
    auth,
    requireRole('superadmin'),
    async (_, res) => {
      const cfg = await configOf(prisma),
        key = await activeKey(cfg);
      res.json({
        code: 0,
        data: {
          ...plain(cfg),
          keyEnc: undefined,
          hasKey: !!key,
          keyMask: maskKey(key),
        },
      });
    }
  );
  app.put(
    '/api/admin/payments/config',
    auth,
    requireRole('superadmin'),
    async (req, res) => {
      const { gatewayUrl, pid, key, notifyUrl, returnUrl, enabled } =
        req.body ?? {};
      const cfg = await configOf(prisma);
      const safeUrl = (v, allowEmpty) =>
        v == null || v === ''
          ? allowEmpty
            ? null
            : false
          : safeGateway(String(v))
          ? String(v).replace(/\/+$/, '')
          : false;
      const gw = safeUrl(gatewayUrl ?? cfg.gatewayUrl, false),
        nu = safeUrl(notifyUrl ?? cfg.notifyUrl, true),
        ru = safeUrl(returnUrl ?? cfg.returnUrl, true);
      if (!gw || nu === false || ru === false)
        return fail(res, '网关或回调地址无效');
      const finalPid =
        pid === undefined
          ? cfg.pid
          : /^\d{1,20}$/.test(String(pid))
          ? String(pid)
          : null;
      if (pid !== undefined && finalPid === null)
        return fail(res, '商户号须为 1 至 20 位数字');
      if (
        key !== undefined &&
        key !== '' &&
        (typeof key !== 'string' || key.length > 128)
      )
        return fail(res, '商户密钥无效');
      if (typeof enabled !== 'boolean') return fail(res, '启用状态无效');
      const finalKey = key ? encryptSecret(key) : cfg.keyEnc;
      if (enabled && (!finalPid || !finalKey))
        return fail(res, '启用前必须填写商户号和密钥');
      const saved = await prisma.paymentConfig.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          gatewayUrl: gw,
          pid: finalPid,
          keyEnc: finalKey,
          notifyUrl: nu,
          returnUrl: ru,
          enabled,
        },
        update: {
          gatewayUrl: gw,
          pid: finalPid,
          keyEnc: finalKey,
          notifyUrl: nu,
          returnUrl: ru,
          enabled,
        },
      });
      await writeAudit(req, 'payment.config_update', 'payment_config', '1', {
        gatewayUrl: gw,
        pid: finalPid,
        notifyUrl: nu,
        returnUrl: ru,
        enabled,
        keyUpdated: !!key,
      });
      res.json({
        code: 0,
        data: {
          ...plain(saved),
          keyEnc: undefined,
          hasKey: !!saved.keyEnc,
          keyMask: maskKey(await activeKey(saved)),
        },
      });
    }
  );
  app.get(
    '/api/admin/payments/orders',
    auth,
    requireRole('superadmin', 'finance'),
    async (req, res) => {
      const {
        current = '1',
        pageSize = '20',
        status,
        type,
        userId,
        keyword,
      } = req.query;
      if (
        ![current, pageSize].every(
          (v) => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)
        ) ||
        +pageSize > 100 ||
        (userId && !validId(userId))
      )
        return fail(res, '查询参数无效');
      const where = {
        ...(status && { status: String(status) }),
        ...(type && { type: String(type) }),
        ...(userId && { userId: BigInt(userId) }),
        ...(keyword && {
          OR: [{ id: String(keyword) }, { tradeNo: String(keyword) }],
        }),
      };
      const [total, rows] = await prisma.$transaction([
        prisma.paymentOrder.count({ where }),
        prisma.paymentOrder.findMany({
          where,
          include: {
            user: { select: { id: true, username: true, nickname: true } },
          },
          orderBy: { createdAt: 'desc' },
          skip: (+current - 1) * +pageSize,
          take: +pageSize,
        }),
      ]);
      res.json({ code: 0, data: { total, rows: plain(rows) } });
    }
  );
  app.post(
    '/api/admin/payments/orders/:id/sync',
    auth,
    requireRole('superadmin', 'finance'),
    async (req, res) => {
      const cfg = await configOf(prisma),
        key = await activeKey(cfg);
      if (!cfg.pid || !key) return fail(res, '支付配置未启用', 503);
      const order = await prisma.paymentOrder.findUnique({
        where: { id: req.params.id },
      });
      if (!order) return fail(res, '订单不存在', 404);
      if (order.status === 'paid')
        return res.json({ code: 0, data: plain(order) });
      const query = { act: 'query', pid: cfg.pid, out_trade_no: order.id };
      query.sign = epaySign(query, key);
      const url = `${cfg.gatewayUrl.replace(
        /\/+$/,
        ''
      )}/api.php?${new URLSearchParams(query)}`;
      const response = await fetch(url, {
        signal: AbortSignal.timeout(15000),
      }).catch(() => null);
      if (!response?.ok) return fail(res, '上游查询失败，请稍后重试', 502);
      const data = scalar(await response.json());
      if (
        !epayVerify(data, key) ||
        data.pid !== cfg.pid ||
        data.trade_status !== 'TRADE_SUCCESS' ||
        !new D(data.money ?? 0).eq(order.amount)
      )
        return fail(res, '上游未确认支付或验签失败', 409);
      const saved = await creditOrder(prisma, order, data.trade_no);
      await writeAudit(req, 'payment.sync', 'payment_order', order.id, {
        tradeNo: data.trade_no,
      });
      res.json({ code: 0, data: plain(saved) });
    }
  );
}
