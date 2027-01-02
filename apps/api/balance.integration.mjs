import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { monitorBalances, parseWallet, balanceView, isTonglian } from './src/lib/channel-balance.js';

export async function testBalance({ db, call, login }) {
  const list = 'channels/balances';
  for (const role of ['finance', 'support']) {
    await login(role);
    await call(list, undefined, 403);
    await call('channels/1/balance', {}, 403, 'PUT');
    await call('channels/1/balance', {}, 403);
  }
  await login('operator');
  const key = 'sk-balance-fixture';
  let hits = 0, creditsStatus = 200;
  let credits = { total_available: 1.25, total_used: 3.75 };
  let status = 200, rate = 500000;
  let data = {
    total_available: 10, total_used: 90, unlimited_quota: false,
    user_quota: { total_available: 8, total_used: 222 }, expires_at: 0,
  };
  const mock = createServer((req, res) => {
    if (req.url === '/dashboard/billing/credit_grants') {
      assert.equal(req.headers.authorization, 'Bearer ' + key);
      return res.writeHead(creditsStatus).end(JSON.stringify(credits));
    }
    if (req.url === '/v1/models')
      return res.writeHead(403).end(JSON.stringify({ error: { code: 'permission_denied', message: key } }));
    if (req.url === '/api/status') {
      assert.equal(req.headers.authorization, undefined);
      return res.end(JSON.stringify({ data: { quota_per_unit: rate } }));
    }
    hits++;
    if (req.url !== '/api/usage/token/' || req.headers.authorization !== 'Bearer ' + key)
      return res.writeHead(401).end();
    res.writeHead(status).end(JSON.stringify({ code: true, message: key, data }));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  try {
    const baseUrl = 'http://127.0.0.1:' + mock.address().port;
    const channel = await call('channels', { name: '上游测试', apiKey: key, baseUrl });
    const other = await call('channels', { name: '其他', apiKey: key, baseUrl, type: 'official' });
    const path = 'channels/' + channel.id;
    const endpoint = path + '/balance';
    const get = async () => (await call(list)).find(row => row.id === channel.id);
    await call('channels/' + other.id + '/balance', {}, 400);
    await call('channels/invalid/balance', {}, 400);
    await call(endpoint, { minutes: 1, threshold: null }, 400, 'PUT');
    await call(endpoint, { minutes: 5, threshold: -1 }, 400, 'PUT');
    assert.equal((await get()).minutes, 0);
    await monitorBalances(db);
    assert.equal(hits, 0);
    await call(endpoint, { minutes: 5, threshold: 10 }, 200, 'PUT');
    await monitorBalances(db);
    await monitorBalances(db);
    assert.equal(hits, 1);
    const first = await get();
    assert.deepEqual(first.low, ['令牌', '账户']);
    assert.equal(first.snapshot.accountUsed, 222);
    assert.equal(first.snapshot.used, 90);
    assert.deepEqual(first.usd, {
      account: 0.000016, token: 0.00002, accountUsed: 0.000444, used: 0.00018,
      threshold: 0.00002, defaultRate: false,
    });
    for (const thresholdUsd of [-1, '1', 0.0000001, 10000000000])
      await call(endpoint, { minutes: 5, thresholdUsd }, 400, 'PUT');
    const policy = await call(endpoint, { minutes: 5, thresholdUsd: 0.000017 }, 200, 'PUT');
    assert.deepEqual(policy.low, ['账户']);
    assert.equal(policy.usd.threshold, 0.000017);
    assert(!JSON.stringify(first).includes(key));
    status = 429;
    const failed = await call(endpoint, {});
    assert.match(failed.error, /429/);
    assert.equal(failed.successAt, first.successAt);
    assert.deepEqual(failed.snapshot, first.snapshot);
    status = 200;
    rate = 1000000;
    const changed = await call(endpoint, {});
    assert.equal(changed.usd.threshold, 0.000017);
    assert.deepEqual(changed.low, ['令牌', '账户']);
    rate = 0;
    assert.equal((await call(endpoint, {})).usd.account, 0.000008);
    data = { total_available: null };
    const invalid = await call(endpoint, {});
    assert(invalid.error);
    assert.equal(invalid.snapshot.token, 10);
    data = { total_available: 0, total_used: 4, unlimited_quota: true, expires_at: 1000 };
    const unlimited = await call(endpoint, {});
    assert.equal(unlimited.snapshot.token, null);
    assert.equal(unlimited.snapshot.account, null);
    assert.equal(unlimited.expired, true);
    assert.deepEqual(unlimited.low, []);
    data.user_quota = { total_available: 0, total_used: 100 };
    assert.deepEqual((await call(endpoint, {})).low, ['账户']);
    await call(endpoint, { minutes: 5, threshold: null }, 200, 'PUT');
    assert.deepEqual((await get()).low, []);
    const before = hits;
    await call(path, { status: 0 }, 200, 'PUT');
    await call(endpoint, {}, 409);
    await monitorBalances(db, new Date(Date.now() + 600000));
    assert.equal(hits, before);
    await call(path, { status: 1, apiKey: 'replacement' }, 200, 'PUT');
    assert.equal((await get()).snapshot, null);
    assert.equal((await get()).minutes, 0);
    await login('superadmin');
    const audit = await call('audit-logs?action=channel.balance.policy');
    assert.equal(audit.total, 3);
    const compatible = await call('channels', {
      name: '兼容渠道', baseUrl: baseUrl + '/v1', type: 'openai_compatible', apiKey: key,
    });
    const root = 'channels/' + compatible.id;
    const balance = root + '/balance';
    const denied = await call(root + '/test', {});
    assert.equal(denied.msg, 'HTTP 403 · 接口权限不足');
    assert(!denied.msg.includes(key));
    assert((await call(list)).some(x => x.id === compatible.id && x.type === 'openai_compatible'));
    await call(balance, { minutes: 5, thresholdUsd: 1.26 }, 200, 'PUT');
    await monitorBalances(db);
    const record = (await call(list)).find(x => x.id === compatible.id);
    assert.equal(record.usd.account, 1.25);
    assert.equal(record.usd.accountUsed, 3.75);
    assert.deepEqual(record.low, ['账户']);
    creditsStatus = 404;
    const missing = await call(balance, {});
    assert.match(missing.error, /404/);
    assert.equal(missing.usd.account, 1.25);
    creditsStatus = 200;
    credits = { total_available: 500, currency: 'CNY' };
    assert.match((await call(balance, {})).error, /美元/);
    const tl = await call('channels', {
      name: '算力渠道', type: 'openai_compatible', baseUrl: 'https://login.apipath.top/v1',
    });
    const tlPath = 'channels/' + tl.id + '/balance';
    assert(isTonglian(tl));
    assert(!isTonglian({ ...tl, baseUrl: 'https://login.apipath.top.example.com' }));
    assert(parseWallet({ object: 'wallet', available_compute: null }).error);
    const wallet = parseWallet({
      object: 'wallet', available_compute: 61.34, compute_balance: 65.34, frozen_compute: 4,
    });
    await call(tlPath, { minutes: 0, thresholdUsd: 70 }, 400, 'PUT');
    await call(tlPath, { minutes: 0, thresholdCompute: 61.34 }, 200, 'PUT');
    const cached = await db.channelBalance.update({
      where: { channelId: BigInt(tl.id) },
      data: { ...wallet, checkedAt: new Date(), successAt: new Date() },
    });
    const view = (await call(list)).find(r => r.id === tl.id);
    assert.deepEqual(view.compute, { available: 61.34, total: 65.34, frozen: 4, threshold: 61.34 });
    assert.deepEqual(view.low, ['可用算力']);
    assert.equal(view.usd.account, null);
    assert.equal(view.consoleUrl, 'https://login.apipath.top/app/wallet');
    assert.equal(balanceView({ ...tl, balance: cached }).usd.threshold, null);
    assert.deepEqual((await call(tlPath, { minutes: 0, thresholdCompute: 61.33 }, 200, 'PUT')).low, []);
    console.log('PASS Tonglian wallet, frozen compute, exact thresholds and separate units');
    console.log('PASS compatible billing, decimal alert, 403 diagnostics and unavailable endpoints');
    assert(!JSON.stringify(audit).includes(key));
    console.log('PASS balance schedule, thresholds, account scope, stale data, expiry, disabled channels and key rotation');
  } finally {
    mock.close();
  }
}
