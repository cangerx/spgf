import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { monitorChannels } from './src/lib/channel-monitor.js';
import { reconcileYesterday, yesterday } from './src/lib/monitor-jobs.js';

export async function testMonitoring({ db, call, login }) {
  const monitor = 'channels/monitor';
  const report = 'finance/reconciliations';
  await login('support');
  await call(monitor, undefined, 403);
  await call(report, undefined, 403);
  await login('operator');
  await call(report, { enabled: true }, 403, 'PUT');
  await call(monitor, { minutes: 1 }, 400, 'PUT');
  await call(monitor + '?days=90', undefined, 400);
  const initial = await call(monitor);
  assert.equal(initial.minutes, 0);
  assert(initial.rows.find(c => c.name === 'primary').switches > 0);
  assert(!JSON.stringify(initial).includes('apiKey'));
  await db.channel.updateMany({ data: { status: 0 } });
  const hits = [];
  let valid = false;
  const mock = createServer((req, res) => {
    hits.push(req.url);
    if (!valid) return res.end('<html>login</html>');
    if (req.url === '/v1/models') {
      res.statusCode = 404;
      return res.end();
    }
    res.end('{"data":[{"id":"demo"}]}');
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  try {
    const baseUrl = 'http://127.0.0.1:' + mock.address().port;
    const channel = await call('channels', { name: '检测', baseUrl });
    assert.equal((await call('channels', { name: '停用', baseUrl, status: 0 })).status, 0);
    await monitorChannels(db);
    assert.equal(hits.length, 0);
    const test = await call('channels/' + channel.id + '/test', {});
    assert.equal(test.ok, false);
    assert.equal(test.msg, '模型列表格式异常');
    await call(monitor, { minutes: 5 }, 200, 'PUT');
    valid = true;
    await monitorChannels(db);
    assert.equal(hits.length, 2);
    const future = new Date(Date.now() + 301000);
    await monitorChannels(db, future);
    assert.deepEqual(hits, ['/v1/models', '/models', '/v1/models', '/models']);
    const stats = (await call(monitor + '?days=7')).rows.find(c => c.id === channel.id);
    assert.equal(stats.lastTestOk, true);
    assert.equal(stats.checks, 2);
    assert.equal(stats.failures, 1);
    assert(stats.latency >= 0);
    const history = await call('channels/' + channel.id + '/checks');
    assert.deepEqual(history.map(c => c.automatic), [true, false]);
    await call(monitor, { minutes: 0 }, 200, 'PUT');
    console.log('PASS monitor permissions, invalid HTML, fallback endpoint, schedule, history and switch counts');
  } finally {
    mock.close();
  }
  await login('finance');
  await call(monitor, { minutes: 5 }, 403, 'PUT');
  assert.equal((await call(report)).enabled, false);
  await call(report, { enabled: 'true' }, 400, 'PUT');
  await call(report, { day: '2020-02-30' }, 400);
  await call(report, { day: '2099-01-01' }, 400);
  assert.equal(yesterday(new Date('2027-01-01T16:00:00Z')), '2027-01-01');
  const day = yesterday();
  const settledAt = new Date(day + 'T00:00:00+08:00');
  const user = await db.user.create({ data: { username: 'monitor-fixture' } });
  const task = {
    modelKey: 'fixture', kind: 'image', userId: user.id,
    channelId: 5001n, quote: { channelName: '核账渠道' }, settledAt,
    reserved: 3, charged: 2, billingState: 'settled', estimatedCost: 1,
  };
  for (const delta of [-1, 86400000]) {
    await db.generationTask.create({
      data: { id: 'outside-' + delta, ...task, settledAt: new Date(+settledAt + delta) },
    });
  }
  await db.generationTask.create({ data: { id: 'missing-entry', ...task } });
  await db.generationTask.create({ data: { id: 'valid-entry', ...task, entries: { create: [
    { userId: user.id, kind: 'hold', amount: -3, balanceAfter: 0, remark: 'hold' },
    { userId: user.id, kind: 'settle', amount: 1, balanceAfter: 1, remark: 'settle' },
  ] } } });
  await reconcileYesterday(db);
  assert.equal(await db.dailyReconciliation.count(), 0);
  await call(report, { enabled: true }, 200, 'PUT');
  await reconcileYesterday(db);
  await reconcileYesterday(db);
  const result = await call(report);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].automatic, true);
  const summary = result.rows[0].channels.find(c => c.id === '5001');
  assert.equal(summary.tasks, 2);
  assert.equal(summary.revenue, '4');
  assert.equal(summary.cost, '2');
  assert.equal(summary.issues, 1);
  assert.deepEqual(summary.issueIds, ['missing-entry']);
  const manual = await call(report, { day });
  assert.equal(manual.automatic, false);
  await reconcileYesterday(db);
  assert.equal((await call(report)).rows[0].automatic, false);
  assert.equal(await db.dailyReconciliation.count(), 1);
  assert.equal(await db.walletEntry.count({ where: { userId: user.id } }), 2);
  await login('superadmin');
  assert.equal((await call('audit-logs?action=finance.reconciliation.run')).total, 1);
  console.log('PASS Beijing daily snapshots, mismatches, idempotence, manual refresh and unchanged ledger');
}
