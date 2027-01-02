import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import ffmpeg from '@ffmpeg-installer/ffmpeg';

export async function testStorage({ db, call, env, password, login }) {
  const base = env.PUBLIC_BASE_URL + '/v1/';
  await login('operator');
  const policy = await call('storage/policy');
  assert.deepEqual(policy.limits, { image: 10, video: 200, audio: 20 });
  assert.equal(policy.days, 7);
  for (const changes of [{ days: 0 }, { extensions: [] }, { limits: { ...policy.limits, image: 11 } }])
    await call('storage/policy', { ...policy, ...changes }, 400, 'PUT');
  const changed = {
    days: 3, extensions: ['png', 'mp4', 'wav'],
    limits: { ...policy.limits, image: 1 },
  };
  await call('storage/policy', changed, 200, 'PUT');
  const auth = async (account) => {
    const res = await fetch(base + 'auth/login', {
      method: 'POST', body: JSON.stringify({ account, password }),
      headers: { 'Content-Type': 'application/json' },
    });
    return { Authorization: 'Bearer ' + (await res.json()).data.token };
  };
  const headers = await auth('billingtest');
  const other = await auth('paytest');
  assert.equal((await fetch(base + 'uploads', { method: 'POST' })).status, 401);
  assert.equal((await (await fetch(base + 'uploads/policy', { headers })).json()).data.days, 3);
  const upload = async (bytes, type, name, status = 200, purpose = 'references') => {
    const body = new FormData();
    body.append('file', new Blob([bytes], { type }), name);
    body.append('purpose', purpose);
    body.append('expiresInDays', '999');
    const response = await fetch(base + 'uploads', { method: 'POST', headers, body });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data.data;
  };
  const media = (...args) => execFileSync(ffmpeg.path, ['-v', 'error', '-f', 'lavfi', '-i', ...args, 'pipe:1']);
  const png = media('color=black:s=64x64', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe');
  const wav = media('anullsrc', '-t', '1', '-f', 'wav');
  const clip = media('color=black:s=64x64:r=20:d=1.25', '-c:v', 'libx264', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4');
  await upload(png, 'video/mp4', 'wrong.mp4', 415);
  await upload(png, 'image/png', 'bad.png', 400, 'audit-evidence');
  await upload(Buffer.concat([png, Buffer.alloc(1024 * 1024)]), 'image/png', 'big.png', 413);
  const image = await upload(png, 'image/png', '素材.png');
  const audio = await upload(wav, 'audio/wav', '音频.wav');
  const video = await upload(clip, 'video/mp4', '参考.mp4');
  assert.equal(audio.kind, 'audio');
  assert.equal(image.filename, '素材.png');
  assert.equal(video.kind, 'video');
  assert(Math.abs(Date.parse(image.expiresAt) - Date.now() - 3 * 86400000) < 60000);
  assert.deepEqual(Buffer.from(await (await fetch(image.url)).arrayBuffer()), png);
  const user = await db.user.findUnique({ where: { username: 'billingtest' } });
  const result = await call(`uploads?kind=video&uploaderId=${user.id}&filename=参考&state=active&channelId=local`);
  assert.equal(result.total, 1);
  assert.equal(result.bytes, clip.length);
  assert.equal(result.rows[0].id, video.id);
  await call('uploads?current=0', undefined, 400);
  const generate = (authHeaders) => fetch(base + 'videos', {
    method: 'POST',
    body: JSON.stringify({ model: 'video', seconds: 6, reference_video: video.url }),
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
  });
  await db.model.update({ where: { modelKey: 'video' }, data: { visibleGroups: ['all'], billReferenceVideo: true, referenceVideoPrice: 100 } });
  assert.equal((await generate(headers)).status, 402);
  assert.equal((await generate(other)).status, 422);
  await db.upload.update({ where: { id: BigInt(video.id) }, data: { expiresAt: new Date(0) } });
  assert.equal((await generate(headers)).status, 422);
  assert.equal((await call('uploads?state=expired')).total, 1);
  process.env.UPLOAD_DIR = env.UPLOAD_DIR;
  const { sweepExpiredUploads } = await import('./src/lib/storage.js');
  await sweepExpiredUploads(db);
  await assert.rejects(access(join(env.UPLOAD_DIR, video.key)));
  assert.equal((await call('uploads?state=expired')).total, 0);
  const objects = new Map();
  let failDelete = false;
  const mock = createServer(async (req, res) => {
    const path = req.url;
    if (req.method === 'PUT') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      objects.set(path, Buffer.concat(chunks));
    } else if (req.method === 'DELETE') {
      if (failDelete) res.statusCode = 403;
      else objects.delete(path);
    } else {
      assert(!req.headers.authorization);
      if (!objects.has(path)) res.statusCode = 404;
      return res.end(objects.get(path));
    }
    res.end();
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  try {
    const endpoint = 'http://127.0.0.1:' + mock.address().port;
    const ch = await call('storage/channels', {
      name: '测试桶', type: 's3', isDefault: true, bucket: 'test', endpoint,
      accessKeyId: 'example', secretKey: 'example-local-key',
    });
    const path = 'storage/channels/' + ch.id;
    assert.equal((await call(path + '/test', {})).ok, true);
    const remote = await upload(png, 'image/png', 'remote.png');
    assert.equal(objects.size, 1);
    await call('uploads/' + image.id, undefined, 200, 'DELETE');
    await assert.rejects(access(join(env.UPLOAD_DIR, image.key)));
    assert.equal(objects.size, 1);
    await login('superadmin');
    await call(path, undefined, 409, 'DELETE');
    await call(path, { bucket: 'another' }, 409, 'PUT');
    failDelete = true;
    await call('uploads/' + remote.id, undefined, 502, 'DELETE');
    assert.equal((await call('uploads?channelId=' + ch.id)).total, 1);
    failDelete = false;
    await call('uploads/' + remote.id, undefined, 200, 'DELETE');
    assert.equal(objects.size, 0);
    await call(path, undefined, 200, 'DELETE');
    assert.equal((await call('audit-logs?action=storage.policy.update')).total, 1);
    console.log('PASS storage policy, uploads, owner, expiry, filters, local/S3 reads and deletion recovery');
  } finally {
    mock.close();
    mock.closeAllConnections();
  }
}
