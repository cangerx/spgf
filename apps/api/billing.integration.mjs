import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
export async function testBilling({ db, call, env, password, passwordHash }) {
  let hits = 0,
    status = 'completed';
  const mock = createServer(async (req, res) => {
    // 等待 multipart 请求写完再响应，避免客户端仍在上传时断开连接。
    const chunks = [];
    for await (const chunk of req) if (req.url.includes('chat')) chunks.push(chunk);
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ status }));
    hits++;
    if (req.url.includes('images'))
      return res.end(JSON.stringify({ data: [{ url: 'test' }] }));
    if (req.url.includes('chat') && JSON.parse(Buffer.concat(chunks)).model === 'text-test') {
      const body = JSON.parse(Buffer.concat(chunks));
      const choices = [{ finish_reason: 'stop', message: { content: 'ok' } }];
      if (body.stream) {
        assert.equal(body.stream_options.include_usage, true);
        assert.equal(body.max_completion_tokens, 50);
        assert(!Object.hasOwn(body, 'max_tokens'));
        res.setHeader('Content-Type', 'text/event-stream');
        res.write('data: ' + JSON.stringify({ choices }) + '\n\ndata: {"usage":{"prompt_to');
        return res.end('kens":1,"completion_tokens":1,"total_tokens":2}}\n\ndata: [DONE]\n\n');
      }
      const usage = {
        normal: { prompt_tokens: 25, completion_tokens: 10, total_tokens: 35 },
        invalid: { input_tokens: -1, output_tokens: 20 },
        excess: { input_tokens: 100000, output_tokens: 2 },
      }[body.user];
      return res.end(JSON.stringify({ choices, usage }));
    }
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
          channels: {
            create: {
              channelId: channel.id,
              unitCost:
                type === 'video' ? '0.05' : type === 'image' ? '0.03' : null,
              referenceCost: type === 'video' ? '0.08' : null,
            },
          },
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
    const catalog = async () => (await (await request('models')).json()).data;
    const restricted = { modelKey: 'video' };
    await db.model.update({
      where: restricted,
      data: { visibleGroups: ['eight'], referenceVideoPrice: '0.125', isHot: true },
    });
    const publicList = await (await fetch(base + 'models')).json();
    assert(!publicList.data.some((item) => ['video', 'rate-test'].includes(item.id)));
    assert.equal(publicList.data.find((item) => item.id === 'llm').capability, 'text');
    assert.equal(publicList.data.find((item) => item.id === 'image').price, 0.2);
    const member = await catalog();
    assert.equal(member[0].id, 'video');
    assert.equal(member[0].price, 0.08);
    assert.equal(member[0].listPrice, 0.1);
    assert.equal(member[0].referenceVideoPrice, 0.1);
    assert(!member.some((item) => item.id === 'rate-test'));
    const tier = { newApiGroup: 'eight' };
    await db.memberTier.update({ where: tier, data: { enabled: false } });
    const fallback = await catalog();
    assert(!fallback.some((item) => item.id === 'video'));
    assert(fallback.some((item) => item.id === 'rate-test'));
    assert.equal((await video()).status, 403);
    await db.memberTier.update({ where: tier, data: { enabled: true } });
    await db.model.update({ where: restricted, data: { referenceVideoPrice: null } });
    console.log('PASS guest catalog, member prices, disabled tier fallback and blocked generation');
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
    status = 'completed';
    const { execFileSync } = await import('node:child_process');
    const { default: ffmpeg } = await import('@ffmpeg-installer/ffmpeg');
    const clip = (seconds) =>
      execFileSync(ffmpeg.path, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `color=black:s=64x64:r=20:d=${seconds}`,
        '-c:v',
        'libx264',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        'pipe:1',
      ]);
    const a = clip(1.25),
      b = clip(3.75);
    const submitRefs = async (...clips) => {
      const form = new FormData();
      form.append('model', 'video');
      form.append('seconds', '10');
      form.append('referenceSeconds', '999');
      for (const bytes of clips)
        form.append(
          'video[]',
          new Blob([bytes], { type: 'video/mp4' }),
          'ref.mp4'
        );
      return fetch(base + 'videos', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        body: form,
      });
    };
    const beforeHits = hits;
    assert.equal((await submitRefs(Buffer.from('broken'))).status, 422);
    assert.equal((await submitRefs(a, b)).status, 402);
    assert.equal(hits, beforeHits);
    await credit('refs-1');
    const result = await submitRefs(a, b);
    assert.equal(result.status, 200);
    const taskId = (await result.json()).id;
    const where = { modelKey: 'video' };
    await db.model.update({ where, data: { billReferenceVideo: false } });
    await request('videos/' + taskId);
    const row = (await call('finance/usage?taskId=' + taskId)).rows[0];
    assert.deepEqual(row.quote.referenceClips, ['1.25', '3.75']);
    assert.equal(row.quote.units, '15');
    assert.equal(row.charged, '1.2');
    assert.equal(await balance(), '0.08');
    await credit('refs-2');
    await credit('refs-3');
    const off = await submitRefs(a, b);
    assert.equal(off.status, 200);
    assert.equal(await balance(), '0.28');
    await db.model.update({
      where,
      data: { billReferenceVideo: true, referenceVideoPrice: '0.125' },
    });
    await credit('dual-a');
    await credit('dual-b');
    assert.equal((await submitRefs(a, b)).status, 402);
    await credit('dual-c');
    const priced = await submitRefs(a, b);
    assert.equal(priced.status, 200);
    const pricedId = (await priced.json()).id;
    assert.equal(await balance(), '0.28');
    await db.model.update({ where, data: { referenceVideoPrice: 0 } });
    await db.modelChannel.updateMany({ data: { referenceCost: '0.5' } });
    await request('videos/' + pricedId);
    const charged = (await call('finance/usage?taskId=' + pricedId)).rows[0];
    assert.equal(charged.quote.priceSource, 'reference_video');
    assert.equal(charged.quote.price, '0.125');
    assert.equal(charged.charged, '1.5');
    assert.equal((await submitRefs(a, b)).status, 200);
    assert.equal(await balance(), '0.28');
    await credit('dual-d');
    assert.equal((await video()).status, 200);
    assert.equal(await balance(), '0.3');
    assert.equal(charged.estimatedCost, '1.2');
    assert.equal(charged.gross, '0.3');
    for (const group of ['day', 'user', 'channel', 'model']) {
      const report = await call('finance/report?group=' + group);
      assert(report.total > 0);
      assert(report.rows.every((r) => r.issues === 0));
      assert.equal(
        report.rows.reduce((n, r) => n + r.missing, 0),
        1
      );
      if (group === 'model')
        assert.equal(
          report.rows.find((r) => r.bucket === 'image').cost,
          '0.03'
        );
    }
    assert.equal((await call('finance/report?group=issues')).total, 0);
    await db.walletEntry.updateMany({
      where: { taskId: pricedId, kind: 'settle' },
      data: { amount: '0.01' },
    });
    assert.equal(
      (await call('finance/report?group=issues')).rows[0].bucket,
      pricedId
    );
    console.log(
      'PASS cost snapshot, gross, 4 reports, missing costs and ledger mismatch'
    );
    console.log(
      'PASS distinct rates, zero override, insufficient funds, frozen price, standard without video'
    );
    console.log(
      'PASS reference video 10 + 1.25 + 3.75 = 15, snapshot, disabled, invalid, insufficient'
    );
    console.log(
      'PASS balance lock, idempotency, video settlement/refund, partial images, chat, manual review'
    );
    const config = {
      type: 'llm', modelKey: 'text-test', displayName: 'Text test',
      price: 2, outputPrice: 6,
      channels: [{ channelId: String(channel.id), unitCost: 1, outputCost: 3 }],
    };
    await call('models', { ...config, outputPrice: -1 }, 400);
    await call('models', { ...config, type: 'image', priceType: 'per_token' }, 400);
    const textModel = await call('models', config);
    assert.equal(textModel.priceType, 'per_token');
    assert.equal(textModel.channels[0].outputCost, 3);
    const listed = (await catalog()).find(m => m.id === config.modelKey);
    assert.equal(listed.price, 1.6);
    assert.equal(listed.outputPrice, 4.8);
    const chat = (options, key) => request('chat/completions', {
      model: config.modelKey, messages: [{ role: 'user', content: 'hi' }], ...options,
    }, key);
    const usage = async id => (await call('finance/usage?taskId=' + id)).rows[0];
    await credit('token-test');
    assert.equal((await chat({ max_tokens: -1 })).status, 400);
    assert.equal((await chat({ max_tokens: 99999999 })).status, 402);
    const tokenResult = await chat({ user: 'normal' }, 'chat-token');
    assert.equal(tokenResult.status, 200);
    const billed = await usage(tokenResult.headers.get('x-task-id'));
    assert.equal(billed.charged, '0.000088');
    assert.equal(billed.estimatedCost, '0.000055');
    assert.equal(billed.quote.inputTokens, 25);
    assert.equal(billed.quote.outputTokens, 10);
    assert.equal((await chat({ user: 'normal' }, 'chat-token')).status, 409);
    const stream = await chat({ stream: true, max_completion_tokens: 50, stream_options: { include_usage: false } });
    assert.match(await stream.text(), /\[DONE\]/);
    const tiny = await usage(stream.headers.get('x-task-id'));
    assert.equal(tiny.charged, '0.0000064');
    assert.equal(tiny.estimatedCost, '0.000004');
    const ledger = (await call('finance/ledger?taskId=' + tiny.id)).rows;
    assert.equal(ledger.length, 2);
    const { Prisma } = await import('@prisma/client');
    assert(new Prisma.Decimal(ledger[0].amount).plus(ledger[1].amount).eq('-0.0000064'));
    const summary = (await call('finance/report?group=model')).rows.find(r => r.bucket === config.modelKey);
    assert.equal(summary.issues, 0);
    assert.equal(summary.revenue, '0.0000944');
    for (const user of ['missing', 'invalid', 'excess']) {
      const id = (await chat({ user })).headers.get('x-task-id');
      const row = await usage(id);
      assert.equal(row.billingState, 'review');
      assert.equal(row.charged, null);
      const review = { id, state: 'settled', reason: '核对后补录' };
      await call('finance/review', review, 400);
      if (user === 'missing') {
        await call('models/' + textModel.id, { outputPrice: 10 }, 200, 'PUT');
        await call('finance/review', { ...review, inputTokens: 25, outputTokens: 10 });
        assert.equal((await usage(id)).charged, billed.charged);
      } else {
        await call('finance/review', { ...review, state: 'released' });
      }
      assert.equal((await call('finance/ledger?taskId=' + id)).total, 2);
    }
    console.log('PASS Token billing, discount, SSE split usage, missing/invalid usage, overage and frozen rates');
  } finally {
    mock.close();
    mock.closeAllConnections();
  }
}
