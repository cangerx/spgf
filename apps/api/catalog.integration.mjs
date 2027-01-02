import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';

export async function testCatalog({ db, call, login }) {
  const path = 'models/upstream';
  for (const role of ['support', 'finance']) {
    await login(role);
    await call(path, {}, 403);
  }
  await login('operator');
  let restricted = false;
  let tokenRate = { quota_type: 0, model_ratio: 1.5, completion_ratio: 2 };
  const mock = createServer((req, res) => {
    if (req.url === '/api/pricing') {
      assert(!req.headers.authorization);
      if (restricted) return res.writeHead(401).end();
      return res.end(JSON.stringify({ data: [
        { model_name: 'test-video', description: '样例', tags: '视频,创作', quota_type: 1, model_price: 0.25 },
        { model_name: 'test-text', ...tokenRate },
        { model_name: 'unavailable' },
      ] }));
    }
    if (req.url !== '/v1/models' || req.headers.authorization !== 'Bearer sk-demo-catalog')
      return res.writeHead(403).end();
    res.end(JSON.stringify({ data: [{ id: 'test-video' }, { id: 'test-text' }, { id: 'test-text' }] }));
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  try {
    const baseUrl = 'http://127.0.0.1:' + mock.address().port;
    const { id: channelId } = await call('channels', { name: '测试目录', baseUrl, apiKey: 'sk-demo-catalog' });
    const preview = await call(path, { channelId });
    assert.equal(preview.rows.length, 2);
    assert.equal(preview.rows[0].description, '样例');
    assert.equal(preview.rows[0].basePrice, '$0.25 / 次');
    assert.match(preview.rows[1].basePrice, /输入 \$3，输出 \$6/);
    assert.deepEqual(preview.rows[1].tokenUsd, { input: 3, output: 6 });
    assert.equal(preview.rows[0].tokenUsd, null);
    tokenRate = { quota_type: '0', model_ratio: '0.3' };
    const quote = async () => (await call(path, { channelId })).rows[1].tokenUsd;
    assert.deepEqual(await quote(), { input: 0.6, output: null });
    tokenRate.completion_ratio = '0';
    assert.deepEqual(await quote(), { input: 0.6, output: 0 });
    tokenRate.billing_mode = 'tiered_expr';
    assert.equal(await quote(), null);
    tokenRate = { quota_type: 0, model_ratio: 1.5, completion_ratio: 2 };
    assert(!JSON.stringify(preview).includes('sk-demo'));
    const items = preview.rows.map(({ modelKey, type, priceType }) => ({ modelKey, type, priceType, price: 2.25 }));
    assert.equal(items[1].priceType, 'per_token');
    await call(path, { channelId, items }, 400);
    items[1].outputPrice = 5;
    items[1].unitCost = 0;
    await call(path, { channelId, items }, 400);
    items[1].outputCost = -0.1;
    await call(path, { channelId, items }, 400);
    items[1].outputCost = 1.2345;
    await call(path, { channelId, items: [{ ...items[0], price: -1 }] }, 400);
    await call(path, { channelId, items: [...items, { ...items[0], modelKey: 'unavailable' }] }, 409);
    assert.equal(await db.model.count({ where: { modelKey: 'test-video' } }), 0);
    assert.equal((await call(path, { channelId, items })).count, 2);
    await call(path, { channelId, items }, 409);
    const text = await db.model.findUniqueOrThrow({ where: { modelKey: 'test-text' }, include: { channels: true } });
    assert.equal(String(text.channels[0].unitCost), '0');
    assert.equal(String(text.channels[0].outputCost), '1.2345');
    assert.equal(text.channels[0].protocolScript, 'openai-chat');
    assert.equal(String(text.outputPrice), '5');
    const saved = await db.model.findUniqueOrThrow({ where: { modelKey: 'test-video' }, include: { channels: true } });
    assert.equal(saved.status, 0);
    assert.equal(saved.description, '样例');
    assert.equal(saved.price.toString(), '2.25');
    assert.deepEqual(saved.tags, ['视频', '创作']);
    assert.equal(saved.channels[0].channelId, BigInt(channelId));
    assert.equal(saved.channels[0].unitCost, null);
    restricted = true;
    await db.setting.upsert({
      where: { key: 'pricingSnapshot:' + channelId },
      create: { key: 'pricingSnapshot:' + channelId, value: { base: baseUrl, date: '2027-01-02', items: [
        { modelKey: 'test-video', type: 'video', basePrice: '$0.5 / 次', description: '预览快照' },
      ] } }, update: {},
    });
    const partial = await call(path, { channelId });
    assert.match(partial.warning, /401/);
    assert.equal(partial.rows[0].snapshotDate, '2027-01-02');
    assert.equal(partial.rows[0].exists, true);
    assert.equal(partial.rows[1].basePrice, null);
    await login('superadmin');
    assert.equal((await call('audit-logs?action=model.import')).total, 1);
    console.log('PASS catalog access, pricing, snapshot fallback, atomic import and duplicate protection');
  } finally {
    mock.close();
  }
}
