import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { autoReview } from './src/lib/moderation.js';

export async function testModeration({ db, call, env, password, login }) {
  let hits = 0;
  const mock = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    res.setHeader('Content-Type', 'application/json');
    const data = req.url === '/moderate' ? { status: 'approved', reason: '通过机审' }
      : req.url === '/error' ? { invalid: true }
      : req.method === 'GET' ? { status: 'completed', url: 'https://example.test/video.mp4' }
      : req.url.includes('images') ? { data: [{ url: 'https://example.test/image.png' }] }
      : { id: 'clip', status: 'queued', url: 'https://example.test/draft' };
    hits++;
    res.end(JSON.stringify(data));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const origin = 'http://127.0.0.1:' + mock.address().port;
  const previous = process.env.MODERATION_URL;
  try {
    const channel = await db.channel.create({ data: { name: 'review', baseUrl: origin } });
    await login('operator');
    for (const type of ['image', 'video']) {
      await call('models', {
        modelKey: 'review-' + type, displayName: type, type, price: 0,
        reviewMode: 'pre', channels: [{ channelId: String(channel.id) }],
      });
    }
    const signIn = async (account) => (await (await fetch(env.PUBLIC_BASE_URL + '/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, password }),
    })).json()).data.token;
    const token = await signIn('paytest');
    const request = (path, body, bearer = token) => fetch(env.PUBLIC_BASE_URL + '/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer },
      body: JSON.stringify(body),
    });
    const word = await call('moderation/keywords', { word: 'CheckWord' });
    const before = await db.walletEntry.count();
    const img = { model: 'review-image', prompt: 'CHECKWORD' };
    const blocked = await request('images/generations', img);
    assert.equal(blocked.status, 422);
    assert.equal((await request('chat/completions', { model: 'llm', messages: [
      { role: 'user', content: [{ type: 'text', text: 'CheckWord' }] },
    ] })).status, 422);
    assert.equal(hits, 0);
    assert.equal(before, await db.walletEntry.count());
    assert.equal((await call('moderation/queue?status=blocked')).total, 2);
    await call('moderation/keywords/' + word.id, { enabled: false }, 200, 'PUT');
    const image = await request('images/generations', img);
    assert.equal(image.status, 202);
    const data = await image.json();
    assert(!data.data);
    const result = 'images/' + data.id + '/result';
    assert.equal((await request(result)).status, 202);
    assert.equal((await request(result, undefined, await signIn('billingtest'))).status, 404);
    const path = 'moderation/queue/';
    const row = (await call('moderation/queue?taskId=' + data.id)).rows[0];
    assert(!('result' in row));
    const decision = { status: 'approved', reason: '样例' };
    await call(path + row.id + '/review', decision);
    await call(path + row.id + '/review', { ...decision, status: 'rejected' }, 409);
    assert.equal((await (await request(result)).json()).data[0].url, 'https://example.test/image.png');
    const video = await (await request('videos', { model: 'review-video' })).json();
    assert(!video.url);
    const route = 'videos/' + video.id;
    const polls = await Promise.all([request(route), request(route)]);
    assert(polls.every(r => r.status === 202));
    const records = await call('moderation/queue?taskId=' + video.id);
    assert.equal(records.total, 1);
    assert.equal((await request(route + '/content')).status, 202);
    await call(path + records.rows[0].id + '/review', { ...decision, status: 'rejected' });
    assert.equal((await request(route)).status, 403);
    assert.equal((await request(route + '/content')).status, 403);
    const item = await db.contentReview.findFirstOrThrow({ where: { kind: 'image', status: 'pending' } });
    process.env.MODERATION_TOKEN = '';
    process.env.MODERATION_URL = origin + '/error';
    await autoReview(db, item);
    assert.equal((await call(path + item.id)).status, 'pending');
    process.env.MODERATION_URL = origin + '/moderate';
    await autoReview(db, item);
    assert.equal((await call(path + item.id)).status, 'approved');
    await login('superadmin');
    assert.equal((await call('audit-logs?action=content.rejected')).total, 1);
    console.log('PASS prompt blocking before billing, approval, rejection, repeated review, delivery gates, mock machine review');
  } finally {
    if (previous === undefined) delete process.env.MODERATION_URL;
    else process.env.MODERATION_URL = previous;
    mock.close();
    mock.closeAllConnections();
  }
}
