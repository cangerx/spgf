import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  // 会员等级默认三档（映射 New API 分组）
  const tiers = [
    { name: '免费版', newApiGroup: 'default', discount: 1.0, sort: 1 },
    { name: '基础会员', newApiGroup: 'basic', discount: 0.9, sort: 2 },
    { name: 'Pro 会员', newApiGroup: 'pro', discount: 0.8, sort: 3 },
  ];
  for (const t of tiers) {
    await prisma.memberTier.upsert({ where: { newApiGroup: t.newApiGroup }, update: {}, create: t });
  }

  // 默认管理员（首次部署后请立即改密）
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Spgf@2027';
  await prisma.adminUser.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      passwordHash: await bcrypt.hash(adminPassword, 10),
      displayName: '超级管理员',
      role: 'superadmin',
    },
  });
  console.log('seed done: admin / ' + adminPassword);
}

main().finally(() => prisma.$disconnect());
