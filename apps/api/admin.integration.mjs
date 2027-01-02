// Run from apps/api with node --env-file=.env admin.integration.mjs
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
const url = new URL(process.env.DATABASE_URL);
assert(['localhost', '127.0.0.1'].includes(url.hostname));
const schema = 'admin_test_' + randomUUID().replaceAll('-', '');
url.searchParams.set('schema', schema);
// 让测试进程中的定时任务和隔离 API 使用同一个临时渠道密钥。
process.env.CHANNEL_KEY_SECRET = randomUUID();
const env = {
  ...process.env,
  DATABASE_URL: url.href,
  JWT_SECRET: randomUUID(),
  PORT: '18197',
  MODERATION_URL: '',
  PUBLIC_BASE_URL: 'http://127.0.0.1:18197',
  UPLOAD_DIR: await mkdtemp(join(tmpdir(), 'spgf-upload-test-')),
};
const db = new PrismaClient({ datasourceUrl: url.href });
let server;
try {
  execFileSync(
    './node_modules/.bin/prisma',
    ['db', 'push', '--skip-generate'],
    { env, stdio: 'inherit' }
  );
  const password = randomUUID();
  const passwordHash = await bcrypt.hash(password, 4);
  const roles = ['superadmin', 'finance', 'support', 'operator'];
  await db.adminUser.createMany({
    data: roles.map((role) => ({ role, username: role, passwordHash })),
  });
  await db.memberTier.create({
    data: { name: '普通', newApiGroup: 'default' },
  });
  const user = await db.user.create({ data: { username: 'fixture' } });
  const userId = String(user.id);
  await db.generationTask.create({
    data: {
      id: 'test-task',
      modelKey: 'fixture',
      status: 'completed',
      userId: user.id,
    },
  });
  server = spawn(process.execPath, ['src/index.js'], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('API failed to start');
    }),
  ]);
  let token;
  async function call(path, body, status = 200, method) {
    const response = await fetch(
      `http://127.0.0.1:${env.PORT}/api/admin/${path}`,
      {
        method: method ?? (body ? 'POST' : 'GET'),
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(body),
      }
    );
    assert.equal(response.status, status, path + ' HTTP ' + response.status);
    return (await response.json()).data;
  }
  const login = async (username) => {
    token = (await call('login', { username, password })).token;
  };
  await call('ops/overview', undefined, 401);
  await login('superadmin');
  const root = token;
  const pricing = {
    modelKey: 'rate-test',
    displayName: '双价验证',
    type: 'video',
    priceType: 'per_second',
    price: 0.1,
    billReferenceVideo: true,
  };
  await call('models', { ...pricing, referenceVideoPrice: -1 }, 400);
  for (const visibleGroups of [[], ['unknown'], ['all', 'default'], 'default'])
    await call('models', { ...pricing, visibleGroups }, 400);
  const configured = await call('models', {
    visibleGroups: ['default'],
    ...pricing,
    referenceVideoPrice: 0.125,
  });
  assert.equal(configured.referenceVideoPrice, 0.125);
  assert.deepEqual(configured.visibleGroups, ['default']);
  const cleared = await fetch(
    `http://127.0.0.1:${env.PORT}/api/admin/models/${configured.id}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ referenceVideoPrice: null }),
    }
  );
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).data.referenceVideoPrice, null);
  const self = await call('me');
  const account = {
    username: 'fixture_admin',
    role: 'support',
    status: 1,
    password,
  };
  const created = await call('admins', account);
  assert(!('passwordHash' in created));
  await call('admins', account, 409);
  await call('admins', { id: self.id, status: 0, role: 'support' }, 400);
  await login(account.username);
  const stale = token;
  await call('admins', undefined, 403);
  await call('admins/logins', undefined, 403);
  await call('channels', undefined, 403);
  token = root;
  await call('admins', { id: created.id, role: 'operator', status: 1 });
  token = stale;
  await call('me', undefined, 401);
  await login(account.username);
  assert.equal((await call('me')).role, 'operator');
  const previous = token;
  token = root;
  const replacement = randomUUID();
  await call('admins', { id: created.id, password: replacement });
  token = previous;
  await call('me', undefined, 401);
  await call('login', { username: account.username, password }, 401);
  token = (
    await call('login', { username: account.username, password: replacement })
  ).token;
  await call('me');
  token = root;
  await call('admins', { id: created.id, role: 'operator', status: 0 });
  await call(
    'login',
    { username: account.username, password: replacement },
    401
  );
  assert.equal(
    (await call('admins/logins?username=fixture_admin&success=false')).total,
    2
  );
  assert.equal((await call('admins?status=0')).total, 1);
  const audit = await call('audit-logs?action=admin.reset_password');
  assert.equal(audit.total, 1);
  assert(!JSON.stringify(audit).includes('passwordHash'));
  console.log('PASS administrator lifecycle, login logs, revocation and audit');
  await call('ops/overview?days=365', undefined, 400);
  const overview = await call('ops/overview');
  assert.equal(overview.success, 1);
  assert.equal(overview.trend.length, 7);
  assert.equal(overview.joined, 1);
  assert.deepEqual(overview.kinds, [{ kind: 'video', total: 1 }]);
  const start = Date.parse(overview.trend[0].date + 'T00:00:00+08:00');
  await db.generationTask.createMany({
    data: [
      { id: 'before', status: 'error', createdAt: new Date(start - 1) },
      { id: 'boundary', status: 'cancelled', createdAt: new Date(start) },
      { id: 'active', status: 'running', createdAt: new Date(start + 1) },
    ].map(row => ({ ...row, modelKey: 'image-test', kind: 'image' })),
  });
  const stats = await call('ops/overview?days=7');
  assert.equal(stats.trend[0].failed, 1);
  assert.equal(stats.trend[1].tasks, 0);
  assert.equal(stats.previous.failed, 1);
  assert.equal(stats.tasks, 3);
  assert.deepEqual(stats.popular[0], { model: 'image-test', total: 2 });
  for (const days of [14, 30]) {
    const longer = await call('ops/overview?days=' + days);
    assert.equal(longer.trend.length, days);
    assert.equal(longer.failed, 2);
    assert.equal(longer.tasks, 4);
  }
  assert.equal(
    (await call(`ops/tasks?userId=${userId}&status=completed`)).total,
    1
  );
  assert.equal((await call('ops/tasks?status=failed')).total, 0);
  const [base] = await call('ops/tiers');
  await call('ops/tiers', { ...base, enabled: false }, 400);
  const tier = await call('ops/tiers', {
    name: '测试',
    sort: 1,
    enabled: true,
    discount: 0.8,
    newApiGroup: 'plus',
  });
  await call(`users/${userId}/member-tier`, { memberTierId: tier.id });
  await call('ops/tiers', { ...tier, enabled: false });
  await call(`users/${userId}/member-tier`, { memberTierId: tier.id }, 400);
  assert.equal(
    (
      await call(
        'audit-logs?username=superadmin&action=memberTier.update&targetId=' +
          tier.id
      )
    ).total,
    1
  );
  await login('finance');
  const plan = await call('ops/plans', {
    name: '测试套餐',
    amount: 10,
    bonus: 1,
    sort: 1,
    enabled: false,
  });
  await call('ops/plans', { ...plan, enabled: true });
  assert.equal((await call('ops/plans'))[0].enabled, true);
  const credit = {
    userId,
    receipt: 'test-001',
    amount: '10.25',
    remark: '测试',
  };
  const entry = await call('finance/entries', credit);
  await call('finance/entries', credit, 409);
  assert.equal((await call('ops/user/' + userId)).balance, '10.25');
  await call('finance/entries', {
    userId,
    reversalOf: entry.id,
    remark: '冲正',
  });
  assert.equal((await call('finance/accounts')).rows[0].balance, '0');
  assert.equal((await call('finance/orders')).total, 1);
  assert.equal((await call('finance/ledger')).total, 2);
  await login('superadmin');
  await (
    await import('./billing.integration.mjs')
  ).testBilling({ db, call, env, password, passwordHash });
  await (
    await import('./payment.integration.mjs')
  ).testPayment({ db, call, env, password, login });
  await (await import('./storage.integration.mjs')).testStorage({ db, call, env, password, login });
  await (await import('./moderation.integration.mjs')).testModeration({ db, call, env, password, login });
  await (await import('./risk.integration.mjs')).testRisk({ db, call, env, password, passwordHash, login });
  await (await import('./monitor.integration.mjs')).testMonitoring({ db, call, login });
  await (await import('./balance.integration.mjs')).testBalance({ db, call, login });
  await (await import('./catalog.integration.mjs')).testCatalog({ db, call, login });
  await login('finance');
  await call('moderation/queue', undefined, 403);
  await call('storage/policy', undefined, 403);
  await call('audit-logs', undefined, 403);
  for (const role of ['support', 'operator']) {
    await login(role);
    assert.equal((await call('ops/user/' + userId)).balance, undefined);
    for (const path of [
      'finance/accounts',
      'ops/plans',
      'ops/tiers',
      'audit-logs',
    ])
      await call(path, undefined, 403);
  }
  console.log(
    'PASS overview/tasks, tier controls, audit filters, plans, credit/reversal, four roles'
  );
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await db.$disconnect();
  await rm(env.UPLOAD_DIR, { recursive: true, force: true });
}
