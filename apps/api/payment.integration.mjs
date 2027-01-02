import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { epaySign } from './src/lib/epay.js';
export async function testPayment({ db, call, env, password, login }) {
  const key = 'local-test-merchant-key';
  const mock = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const q = Object.fromEntries(url.searchParams);
    const data = {
      pid: q.pid,
      trade_no: 'EPAY-SYNC-1',
      out_trade_no: q.out_trade_no,
      type: 'alipay',
      money: '5.00',
      trade_status: 'TRADE_SUCCESS',
    };
    data.sign = epaySign(data, key);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  let userToken;
  try {
    await login('superadmin');
    const gateway = `http://127.0.0.1:${mock.address().port}`;
    const cfg = await call(
      'payments/config',
      {
        gatewayUrl: gateway,
        pid: '1001',
        key,
        notifyUrl: `http://127.0.0.1:${env.PORT}/v1/payments/notify`,
        returnUrl: `http://127.0.0.1:${env.PORT}/v1/payments/return`,
        enabled: true,
      },
      200,
      'PUT'
    );
    assert.equal(cfg.hasKey, true);
    assert.equal('keyEnc' in cfg, false);
    const v1 = (path, body, token) =>
      fetch(`http://127.0.0.1:${env.PORT}/v1/` + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: 'Bearer ' + token }),
        },
        body: JSON.stringify(body),
      });
    const user = await db.user.create({
      data: {
        username: 'paytest',
        passwordHash: await (
          await import('bcryptjs')
        ).default.hash(password, 4),
      },
    });
    userToken = (
      await (
        await v1('auth/login', { account: user.username, password })
      ).json()
    ).data.token;
    const plan = await call('ops/plans', {
      name: '易支付套餐',
      amount: 10,
      bonus: 2,
      sort: 1,
      enabled: true,
    });
    const wallet = async (query = '') =>
      (await (await v1('wallet' + query, undefined, userToken)).json()).data;
    assert.equal((await v1('wallet')).status, 401);
    assert.equal((await v1('wallet?current=0', undefined, userToken)).status, 400);
    const initial = await wallet();
    assert.equal(initial.balance, '0');
    assert.equal(initial.total, 0);
    assert(initial.plans.some((item) => item.id === plan.id));
    const created = await (
      await v1(
        'payments/orders',
        { planId: plan.id, type: 'alipay' },
        userToken
      )
    ).json();
    const { order, submit } = created.data;
    assert.equal(submit.params.money, '10.00');
    assert.equal(submit.params.sign, epaySign(submit.params, key));
    assert.equal(submit.action, gateway + '/xpay/epay/submit.php');
    const notify = async (fields) => {
      const params = new URLSearchParams(fields);
      return (
        await fetch(`http://127.0.0.1:${env.PORT}/v1/payments/notify?${params}`)
      ).text();
    };
    const base = {
      pid: '1001',
      out_trade_no: order.id,
      trade_status: 'TRADE_SUCCESS',
      money: '10.00',
      trade_no: 'EPAY-1',
      type: 'alipay',
    };
    assert.equal(await notify({ ...base, sign: '0'.repeat(32) }), 'fail');
    assert.equal(
      await notify({
        ...base,
        money: '1.00',
        sign: epaySign({ ...base, money: '1.00' }, key),
      }),
      'success'
    );
    assert.equal(await db.walletEntry.count({ where: { userId: user.id } }), 0);
    assert.equal(
      await notify({ ...base, sign: epaySign(base, key) }),
      'success'
    );
    assert.equal(
      await notify({ ...base, sign: epaySign(base, key) }),
      'success'
    );
    assert.equal(await db.walletEntry.count({ where: { userId: user.id } }), 2);
    assert.equal(
      String(
        (
          await db.walletEntry.aggregate({
            where: { userId: user.id },
            _sum: { amount: true },
          })
        )._sum.amount
      ),
      '12'
    );
    assert.equal(
      (await call('payments/orders?status=paid')).rows[0].tradeNo,
      'EPAY-1'
    );
    const ledger = await wallet('?pageSize=1');
    assert.equal(ledger.balance, '12');
    assert.equal(ledger.total, 2);
    assert.equal(ledger.rows.length, 1);
    assert(!('remark' in ledger.rows[0]));
    assert.notEqual(ledger.rows[0].id, (await wallet('?current=2&pageSize=1')).rows[0].id);
    const custom = await (
      await v1('payments/orders', { amount: '5.00', type: 'wxpay' }, userToken)
    ).json();
    assert.equal(custom.data.order.status, 'pending');
    const synced = await call(
      'payments/orders/' + custom.data.order.id + '/sync',
      {}
    );
    assert.equal(synced.status, 'paid');
    assert.equal(synced.tradeNo, 'EPAY-SYNC-1');
    assert.equal(
      String(
        (
          await db.walletEntry.aggregate({
            where: { userId: user.id },
            _sum: { amount: true },
          })
        )._sum.amount
      ),
      '17'
    );
    const redirect = await fetch(
      `http://127.0.0.1:${env.PORT}/v1/payments/return?${new URLSearchParams({
        ...base,
        sign: epaySign(base, key),
      })}`,
      { redirect: 'manual' }
    );
    assert.equal(redirect.status, 302);
    assert.equal(new URL(redirect.headers.get('location')).pathname, '/wallet');
    assert.equal((await wallet()).balance, '17');
    assert(redirect.headers.get('location').includes('status=paid'));
    await call('payments/config', { enabled: false }, 200, 'PUT');
    assert.equal(
      (await v1('payments/orders', { amount: '1.00' }, userToken)).status,
      503
    );
    assert.equal(
      (await call('audit-logs?action=payment.config_update')).total,
      2
    );
    console.log(
      'PASS epay config/sign, notify verify/idempotency, bonus, query sync, return, disable'
    );
  } finally {
    mock.close();
    mock.closeAllConnections();
  }
}
