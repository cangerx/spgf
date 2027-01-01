import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import registerChannelRoutes from './routes/channels.js';
import registerModelRoutes from './routes/models.js';
import registerSettingRoutes from './routes/settings.js';

const prisma = new PrismaClient();
const app = express();
app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const PORT = Number(process.env.PORT || 8000);

// ---------- 工具 ----------
const auth = (req, res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ code: 'AUTH_REQUIRED', message: '未登录' });
  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ code: 'AUTH_INVALID', message: '登录已过期' });
  }
};

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.admin.role) ? next() : res.status(403).json({ code: 'FORBIDDEN', message: '无权限' });

const writeAudit = async (req, action, targetType, targetId, detail) => {
  try {
    await prisma.auditLog.create({
      data: { adminId: BigInt(req.admin.sub), action, targetType, targetId: String(targetId ?? ''), detail, ip: req.ip },
    });
  } catch (e) {
    console.error('audit failed', e.message);
  }
};

// ---------- 健康 ----------
app.get('/health', (_req, res) => res.json({ ok: true, service: 'spgf-api', time: new Date().toISOString() }));

// ---------- 登录 ----------
app.post('/api/admin/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ code: 'BAD_REQUEST', message: '用户名和密码必填' });
  const admin = await prisma.adminUser.findUnique({ where: { username } });
  if (!admin || admin.status !== 1 || !(await bcrypt.compare(password, admin.passwordHash))) {
    return res.status(401).json({ code: 'BAD_CREDENTIALS', message: '用户名或密码错误' });
  }
  await prisma.adminUser.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } });
  const token = jwt.sign({ sub: admin.id.toString(), username: admin.username, role: admin.role }, JWT_SECRET, { expiresIn: '12h' });
  res.json({ code: 0, data: { token, admin: { id: admin.id.toString(), username: admin.username, displayName: admin.displayName, role: admin.role } } });
});

app.get('/api/admin/me', auth, async (req, res) => {
  const admin = await prisma.adminUser.findUnique({ where: { id: BigInt(req.admin.sub) } });
  if (!admin || admin.status !== 1) return res.status(401).json({ code: 'AUTH_INVALID', message: '账号已禁用' });
  res.json({ code: 0, data: { id: admin.id.toString(), username: admin.username, displayName: admin.displayName, role: admin.role } });
});

// ---------- 用户管理 ----------
app.get('/api/admin/users', auth, async (req, res) => {
  const { current = '1', pageSize = '20', keyword = '', status = '' } = req.query;
  const where = {
    ...(status !== '' ? { status: Number(status) } : {}),
    ...(keyword ? { OR: [{ username: { contains: keyword } }, { phone: { contains: keyword } }, { nickname: { contains: keyword } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, orderBy: { id: 'desc' }, skip: (Number(current) - 1) * Number(pageSize), take: Number(pageSize), include: { memberTier: true } }),
  ]);
  res.json({ code: 0, data: { total, rows: rows.map(({ passwordHash, ...u }) => ({ ...u, id: u.id.toString(), memberTierId: u.memberTierId?.toString() ?? null, memberTier: u.memberTier && { ...u.memberTier, id: u.memberTier.id.toString() } })) } });
});

app.post('/api/admin/users/:id/status', auth, requireRole('superadmin', 'operator'), async (req, res) => {
  const { status, banReason } = req.body || {};
  const user = await prisma.user.update({ where: { id: BigInt(req.params.id) }, data: { status: Number(status), banReason: status === 1 ? null : banReason } });
  await writeAudit(req, status === 1 ? 'user.unban' : 'user.ban', 'user', req.params.id, { status, banReason });
  res.json({ code: 0, data: { id: user.id.toString(), status: user.status } });
});

app.post('/api/admin/users/:id/member-tier', auth, requireRole('superadmin', 'operator'), async (req, res) => {
  const { memberTierId } = req.body || {};
  await prisma.user.update({ where: { id: BigInt(req.params.id) }, data: { memberTierId: memberTierId ? BigInt(memberTierId) : null } });
  await writeAudit(req, 'user.set_tier', 'user', req.params.id, { memberTierId });
  res.json({ code: 0, data: { ok: true } });
});

// ---------- 会员等级 ----------
app.get('/api/admin/member-tiers', auth, async (_req, res) => {
  const rows = await prisma.memberTier.findMany({ orderBy: { sort: 'asc' } });
  res.json({ code: 0, data: rows.map((t) => ({ ...t, id: t.id.toString() })) });
});

// ---------- 审计日志 ----------
app.get('/api/admin/audit-logs', auth, requireRole('superadmin'), async (req, res) => {
  const { current = '1', pageSize = '20' } = req.query;
  const [total, rows] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.findMany({ orderBy: { id: 'desc' }, skip: (Number(current) - 1) * Number(pageSize), take: Number(pageSize) }),
  ]);
  res.json({ code: 0, data: { total, rows: rows.map((r) => ({ ...r, id: r.id.toString(), adminId: r.adminId.toString() })) } });
});

// 渠道管理 / 模型目录（任务 #4）
registerChannelRoutes(app, { prisma, auth, requireRole, writeAudit });
registerModelRoutes(app, { prisma, auth, requireRole, writeAudit });
registerSettingRoutes(app, { prisma, auth, requireRole, writeAudit });

app.listen(PORT, () => console.log(`spgf-api listening on :${PORT}`));
