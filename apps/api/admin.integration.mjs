// Run from apps/api with node --env-file=.env admin.integration.mjs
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
const env = {
  ...process.env,
  DATABASE_URL: url.href,
  JWT_SECRET: randomUUID(),
  PORT: '18197',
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
  async function call(path, body, status = 200) {
    const response = await fetch(
      `http://127.0.0.1:${env.PORT}/api/admin/${path}`,
      {
        method: body ? 'POST' : 'GET',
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
  assert.equal((await call('ops/overview')).success, 1);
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
}
