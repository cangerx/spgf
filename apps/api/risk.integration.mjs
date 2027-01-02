import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { beijingDayStart } from './src/lib/risk.js';

export async function testRisk({ db, call, env, password, passwordHash, login }) {
  const path = 'settings/generation';
  const base = 'http://127.0.0.1:' + env.PORT + '/v1/';
  const defaults = {
    dailyLimit: 0, concurrentLimit: 0, maxVideoSeconds: 0, submitTimeoutSeconds: 0,
    failoverEnabled: false,
  };
  const save = (patch, status = 200) => call(path, { ...defaults, ...patch }, status, 'PUT');
  for (const role of ['finance', 'support']) {
    await login(role);
    await call(path, undefined, 403);
    await save({}, 403);
  }
  await login('operator');
  assert.deepEqual(await call(path), defaults);
  for (const bad of [
    { dailyLimit: -1 }, { concurrentLimit: 1.2 }, { maxVideoSeconds: 86401 },
    { submitTimeoutSeconds: '1' }, { failoverEnabled: 'false' }, { unknown: true },
  ]) await save(bad, 400);
  await call(path, { dailyLimit: 1 }, 400, 'PUT');
  const limits = await save({ concurrentLimit: 1, maxVideoSeconds: 6 });
  await login('superadmin');
  assert.deepEqual(await call(path), limits);
  const audit = await call('audit-logs?action=settings.generation.update');
  assert.equal(audit.total, 1);
  assert.deepEqual(audit.rows[0].detail, { before: defaults, after: limits });
  assert(!('dailyLimit' in (await (await fetch(base + 'site')).json()).data));
  assert.equal(beijingDayStart(new Date('2027-01-01T15:59:59Z')).toISOString(), '2026-12-31T16:00:00.000Z');
  assert.equal(beijingDayStart(new Date('2027-01-01T16:00:00Z')).toISOString(), '2027-01-01T16:00:00.000Z');

  const hits = [];
  let mode = 200, backupStatus = 200, result = 'completed';
  const mock = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    const name = req.url.split('/')[1];
    hits.push(name + ':' + req.method);
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ status: result }));
    const status = name === 'primary' ? mode : backupStatus;
    if (status === 'timeout') return;
    if (status === 'disconnect') return req.socket.destroy();
    if (status === 'ambiguous') {
      res.statusCode = 429;
      return res.end('{"task_id":"accepted"}');
    }
    res.statusCode = status;
    if (status !== 200) return res.end('{"error":{"message":"busy"}}');
    if (req.url.includes('images')) return res.end('{"data":[{"url":"test"}]}');
    res.end(JSON.stringify({ id: 'remote-' + hits.length, status: 'queued' }));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  try {
    const bindings = [];
    for (const name of ['primary', 'incompatible', 'backup']) {
      const channel = await db.channel.create({
        data: { name, baseUrl: 'http://127.0.0.1:' + mock.address().port + '/' + name },
      });
      bindings.push({
        channelId: channel.id, priority: bindings.length + 1,
        protocolScript: name === 'incompatible' ? 'different' : 'common',
        unitCost: name === 'backup' ? '0.04' : '0.01',
        referenceCost: name === 'backup' ? '0.08' : null,
      });
    }
    for (const [type, priceType] of [['video', 'per_second'], ['video', 'per_run'], ['image', 'per_image']]) {
      await db.model.create({ data: {
        modelKey: 'risk-' + priceType, displayName: '测试', type, priceType,
        price: '0.1', billReferenceVideo: false, channels: { create: bindings },
      } });
    }
    const user = await db.user.create({ data: { username: 'risktest', passwordHash } });
    await call('finance/entries', { userId: String(user.id), receipt: 'risk', amount: '20', remark: '风控测试' });
    const auth = await fetch(base + 'auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: user.username, password }),
    });
    const { data: { token } } = await auth.json();
    const request = (route, body, key) => fetch(base + route, {
      headers: {
        Authorization: 'Bearer ' + token,
        ...(!(body instanceof FormData) && { 'Content-Type': 'application/json' }),
        ...(key && { 'Idempotency-Key': key }),
      },
      method: body ? 'POST' : 'GET',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
    const task = response => db.generationTask.findUniqueOrThrow({
      where: { id: response.headers.get('x-task-id') }, include: { entries: true },
    });
    const video = key => request('videos', { model: 'risk-per_second', seconds: 6 }, key);
    const image = () => request('images/generations', { model: 'risk-per_image', n: 2 });
    assert.equal((await request('videos', { model: 'risk-per_run' })).status, 400);
    assert.equal((await request('videos', { model: 'risk-per_run', duration: 7 })).status, 400);
    const pair = await Promise.all([video('one'), video('two')]);
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 429]);
    const first = await task(pair.find(r => r.ok));
    assert.equal((await video(first.requestKey)).status, 409);
    assert.equal((await image()).status, 429);
    assert.equal(hits.length, 1);
    assert.equal(await db.walletEntry.count({ where: { userId: user.id, kind: 'hold' } }), 1);
    result = 'failed';
    await request('videos/' + first.id);
    await save({ dailyLimit: 1 });
    mode = 429;
    const refused = await image();
    assert.equal((await task(refused)).billingState, 'released');
    assert.equal(hits.at(-1), 'primary:POST');
    await save({ dailyLimit: 1, failoverEnabled: true });
    const success = await image();
    const row = await task(success);
    assert.equal(row.billingState, 'settled');
    assert.equal(row.meta.count, 1);
    assert.deepEqual(row.meta.failovers, [{ fromId: String(bindings[0].channelId), from: 'primary', to: 'backup', reason: 'HTTP 429' }]);
    assert.equal(row.channelId, bindings[2].channelId);
    assert.equal(String(row.estimatedCost), '0.04');
    assert.deepEqual(row.entries.map(e => e.kind).sort(), ['hold', 'settle']);
    assert.equal((await video()).status, 429);
    assert.deepEqual(hits, ['primary:POST', 'primary:GET', 'primary:POST', 'primary:POST', 'backup:POST']);
    await db.generationTask.update({
      where: { id: row.id }, data: { createdAt: new Date(+beijingDayStart(new Date()) - 1) },
    });
    result = 'completed';
    const form = new FormData();
    form.append('model', 'risk-per_second');
    form.append('seconds', '6');
    const clip = execFileSync(ffmpeg.path, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x64:r=20:d=1',
      '-c:v', 'libx264', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
    ]);
    form.append('video[]', new Blob([clip], { type: 'video/mp4' }), 'ref.mp4');
    const submitted = await request('videos', form);
    assert.equal(submitted.status, 200);
    await request('videos/' + (await submitted.json()).id);
    assert.deepEqual(hits.slice(-3), ['primary:POST', 'backup:POST', 'backup:GET']);
    const saved = await task(submitted);
    assert.equal(saved.quote.costSource, 'reference_video');
    assert.equal(saved.quote.channelName, 'backup');
    assert.equal(String(saved.estimatedCost), '0.56');
    assert.equal(String(saved.charged), '0.6');
    assert.equal(saved.entries.length, 2);
    console.log('PASS generation settings, audit, quotas, idempotency, routing and reference costs');

    await save({ failoverEnabled: true, submitTimeoutSeconds: 1 });
    for (mode of [403, 408, 503, 'ambiguous', 'timeout', 'disconnect']) {
      const before = hits.length;
      const response = await video();
      assert.equal(response.status, typeof mode === 'number' ? mode : 502);
      assert.equal((await task(response)).billingState, mode === 403 ? 'released' : 'review');
      assert.equal(hits.length, before + 1);
    }
    mode = 429;
    backupStatus = 429;
    const exhausted = await task(await video());
    assert.equal(exhausted.billingState, 'released');
    assert.deepEqual(exhausted.entries.map(e => e.kind).sort(), ['hold', 'release']);
    await save({ dailyLimit: 2 });
    assert.equal((await video()).status, 429);
    await save({ failoverEnabled: true });
    const closed = createServer();
    closed.listen(0, '127.0.0.1');
    await once(closed, 'listening');
    const closedUrl = 'http://127.0.0.1:' + closed.address().port;
    await new Promise(resolve => closed.close(resolve));
    await db.channel.update({ where: { id: bindings[0].channelId }, data: { baseUrl: closedUrl } });
    await db.modelChannel.updateMany({ where: { channelId: bindings[2].channelId }, data: { unitCost: null } });
    backupStatus = 200;
    const fallback = await task(await image());
    assert.equal(fallback.billingState, 'settled');
    assert.equal(fallback.meta.failovers[0].reason, 'ECONNREFUSED');
    assert.equal(fallback.estimatedCost, null);
    assert.equal(fallback.quote.costRate, null);
    await db.channel.update({ where: { id: bindings[2].channelId }, data: { baseUrl: closedUrl } });
    const offline = await image();
    assert.equal(offline.status, 502);
    assert.equal((await task(offline)).billingState, 'released');
    console.log('PASS refused connections, missing backup costs and offline refund');
    await save(defaults);
    console.log('PASS no retry after uncertain acceptance, timeout, disconnect or policy rejection');
  } finally {
    mock.close();
    mock.closeAllConnections();
  }
}
