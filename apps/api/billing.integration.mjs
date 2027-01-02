import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
export async function testBilling({ db, call, env, password, passwordHash }) {
  let hits = 0,
    status = 'completed';
  const mock = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ status }));
    hits++;
    if (req.url.includes('images'))
      return res.end(JSON.stringify({ data: [{ url: 'test' }] }));
    if (req.url.includes('chat'))
      return res.end(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }] })
      );
    if (status === 'unknown') {
      res.statusCode = 503;
      return res.end();
    }
    res.end(JSON.stringify({ id: 'mock-' + hits, status: 'queued' }));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  try {
    const channel = await db.channel.create({
      data: {
        name: 'mock',
        baseUrl: `http://127.0.0.1:${mock.address().port}`,
      },
    });
    for (const [type, priceType, price] of [
      ['video', 'per_second', '0.1'],
      ['image', 'per_image', '0.2'],
      ['llm', 'per_run', '0.1'],
    ])
      await db.model.create({
        data: {
          type,
          modelKey: type,
          displayName: type,
          price,
          priceType,
          channels: { create: { channelId: channel.id } },
        },
      });
    const user = await db.user.create({
      data: {
        username: 'billingtest',
        passwordHash,
        memberTier: {
          create: { name: '测试八折', newApiGroup: 'eight', discount: '0.8' },
        },
      },
    });
    const userId = String(user.id),
      base = `http://127.0.0.1:${env.PORT}/v1/`;
    const auth = await fetch(base + 'auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: user.username, password }),
    });
    const {
      data: { token },
    } = await auth.json();
    const request = (path, body, key) =>
      fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          ...(key && { 'Idempotency-Key': key }),
        },
        body: JSON.stringify(body),
      });
    const video = (key) =>
      request('videos', { model: 'video', seconds: 6 }, key);
    const balance = async () =>
      String(
        (
          await db.walletEntry.aggregate({
            where: { userId: user.id },
            _sum: { amount: true },
          })
        )._sum.amount
      );
    const credit = (receipt) =>
      call('finance/entries', {
        userId,
        amount: '0.50',
        receipt,
        remark: '计费测试',
      });
    assert.equal((await video()).status, 402);
    assert.equal(hits, 0);
    await credit('bill-a');
    const pair = await Promise.all([video('a'), video('b')]);
    assert.deepEqual(pair.map((r) => r.status).sort(), [200, 402]);
    const index = pair.findIndex((r) => r.ok);
    const { id } = await pair[index].json();
    assert(id.startsWith('video_'));
    assert.equal((await video(['a', 'b'][index])).status, 409);
    assert.equal(hits, 1);
    assert.equal(await balance(), '0.02');
    await Promise.all([request('videos/' + id), request('videos/' + id)]);
    assert.equal(
      (await call('finance/usage?taskId=' + id)).rows[0].charged,
      '0.48'
    );
    assert.equal((await call('finance/ledger?taskId=' + id)).total, 2);
    await credit('bill-b');
    status = 'failed';
    const failed = await (await video()).json();
    await request('videos/' + failed.id);
    assert.equal(await balance(), '0.52');
    assert.equal(
      (await request('images/generations', { model: 'image', n: 2 })).status,
      200
    );
    assert.equal(await balance(), '0.36');
    assert.equal(
      (await request('chat/completions', { model: 'llm' })).status,
      200
    );
    assert.equal(await balance(), '0.28');
    await credit('bill-c');
    status = 'unknown';
    const uncertain = await video();
    assert.equal(uncertain.status, 503);
    const review = {
      id: uncertain.headers.get('x-task-id'),
      state: 'released',
      reason: '上游确认未受理',
    };
    await call('finance/review', review);
    await call('finance/review', review, 409);
    assert.equal(await balance(), '0.78');
    console.log(
      'PASS balance lock, idempotency, video settlement/refund, partial images, chat, manual review'
    );
  } finally {
    mock.close();
    mock.closeAllConnections();
  }
}
