import express from 'express';
import registerFinance from './routes/finance.js';
import registerOperations from './routes/operations.js';
import registerPayments from './routes/payments.js';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import registerChannelRoutes from './routes/channels.js';
import registerModelRoutes from './routes/models.js';
import registerSettingRoutes from './routes/settings.js';
import registerStorageRoutes from './routes/storage.js';
import registerAuthRoutes from './routes/auth.js';
import registerGatewayRoutes from './routes/gateway.js';
import { createUserAuth } from './lib/gateway.js';
import { UPLOAD_ROOT } from './lib/storage.js';

const prisma = new PrismaClient();
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false, limit: '64kb' }));

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const PORT = Number(process.env.PORT || 8000);

// ---------- 工具 ----------
const auth = async (req, res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ code: 'AUTH_REQUIRED', message: '未登录' });
  try {
    const claims = jwt.verify(token, JWT_SECRET);
    if (claims.type !== 'admin') throw new Error('admin required');
    const admin = await prisma.adminUser.findUnique({ where: { id: BigInt(claims.sub) } });
    if (admin?.status !== 1 || (claims.version ?? 0) !== admin.sessionVersion || !adminRoles.includes(admin.role)) throw new Error('inactive admin');
    req.admin = { ...claims, role: admin.role };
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

import registerAdmins, { adminRoles } from './routes/admins.js';
registerAdmins(app, { prisma, auth, requireRole });
app.use(['/api/admin/channels','/api/admin/models','/api/admin/settings','/api/admin/storage','/api/admin/uploads'], auth, requireRole('superadmin','operator'));

// ---------- 登录 ----------
app.post('/api/admin/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || !username || username.length > 100 || typeof password !== 'string' || !password) return res.status(400).json({ code: 'BAD_REQUEST', message: '用户名或密码格式错误' });
  const admin = await prisma.adminUser.findUnique({ where: { username } });
  const success = !!admin && admin.status === 1 && adminRoles.includes(admin.role) && await bcrypt.compare(password, admin.passwordHash);
  await prisma.adminLoginLog.create({ data: { username, success, ip: req.ip, agent: req.get('user-agent')?.slice(0, 300) } });
  if (!success) {
    return res.status(401).json({ code: 'BAD_CREDENTIALS', message: '用户名或密码错误' });
  }
  await prisma.adminUser.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } });
  const token = jwt.sign({ type: 'admin', version: admin.sessionVersion, sub: admin.id.toString(), username: admin.username, role: admin.role }, JWT_SECRET, { expiresIn: '12h' });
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
    ...(keyword ? { OR: [...(/^\d{1,18}$/.test(keyword) ? [{ id: BigInt(keyword) }] : []), ...['username', 'phone', 'nickname', 'email'].map(k => ({ [k]: { contains: String(keyword) } }))] } : {}),
    ...(/^\d{1,18}$/.test(req.query.memberTierId) ? { memberTierId: BigInt(req.query.memberTierId) } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, orderBy: { id: 'desc' }, skip: (Number(current) - 1) * Number(pageSize), take: Number(pageSize), include: { memberTier: true } }),
  ]);
  res.json({ code: 0, data: { total, rows: rows.map(({ passwordHash, ...u }) => ({ ...u, id: u.id.toString(), memberTierId: u.memberTierId?.toString() ?? null, memberTier: u.memberTier && { ...u.memberTier, id: u.memberTier.id.toString() } })) } });
});

// 新建用户（后台手工创建，如测试账号/渠道合作账号）
async function enabledTier(id) {
  if (!['string', 'number'].includes(typeof id) || !/^[1-9]\d{0,17}$/.test(String(id))) return false;
  return Boolean(await prisma.memberTier.findFirst({
    where: { id: BigInt(id), enabled: true }, select: { id: true },
  }));
}

app.post('/api/admin/users', auth, requireRole('superadmin', 'operator'), async (req, res) => {
  const { username, phone, email, nickname, password, memberTierId } = req.body || {};
  if (memberTierId && !await enabledTier(memberTierId)) return res.status(400).json({code:'INVALID_TIER', message:'等级不存在或已停用'});
  if (!username && !phone && !email) return res.status(400).json({ code: 'BAD_REQUEST', message: '用户名、手机号、邮箱至少填一项' });
  try {
    const user = await prisma.user.create({
      data: {
        username: username || null,
        phone: phone || null,
        email: email || null,
        nickname: nickname || null,
        passwordHash: password ? await bcrypt.hash(password, 10) : null,
        memberTierId: memberTierId ? BigInt(memberTierId) : null,
      },
    });
    await writeAudit(req, 'user.create', 'user', user.id, { username, phone, email, nickname });
    res.json({ code: 0, data: { id: user.id.toString() } });
  } catch (e) {
    if (e.code === 'P2002') return res.status(409).json({ code: 'CONFLICT', message: '用户名/手机号/邮箱已存在' });
    throw e;
  }
});

app.delete('/api/admin/users/:id', auth, requireRole('superadmin'), async (req, res) => {
  try {
    await prisma.user.delete({ where: { id: BigInt(req.params.id) } });
  } catch (err) {
    if (err.code === 'P2003') return res.status(409).json({ code: 'HAS_RECORDS', message: '该用户存在关联记录，请改为封禁' });
    throw err;
  }
  await writeAudit(req, 'user.delete', 'user', req.params.id, {});
  res.json({ code: 0, data: { ok: true } });
});

app.post('/api/admin/users/:id/status', auth, requireRole('superadmin', 'operator'), async (req, res) => {
  const { status, banReason } = req.body || {};
  const user = await prisma.user.update({ where: { id: BigInt(req.params.id) }, data: { status: Number(status), banReason: status === 1 ? null : banReason } });
  await writeAudit(req, status === 1 ? 'user.unban' : 'user.ban', 'user', req.params.id, { status, banReason });
  res.json({ code: 0, data: { id: user.id.toString(), status: user.status } });
});

app.post('/api/admin/users/:id/member-tier', auth, requireRole('superadmin', 'operator'), async (req, res) => {
  const { memberTierId } = req.body || {};
  if (memberTierId && !await enabledTier(memberTierId)) return res.status(400).json({code:'INVALID_TIER', message:'等级不存在或已停用'});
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
  const { current = '1', pageSize = '20', username, action, targetType, targetId, ip } = req.query;
  if (![current, pageSize].every(v => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)) || +pageSize > 100) {
    return res.status(400).json({ code: 'INVALID', message: '分页参数无效' });
  }
  const match = v => ({ contains: String(v).trim(), mode: 'insensitive' });
  const where = {
    ...(username && { adminUser: { username: match(username) } }),
    ...(action && { action: match(action) }),
    ...(targetType && { targetType: String(targetType) }),
    ...(targetId && { targetId: String(targetId) }),
    ...(ip && { ip: String(ip) }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, include: { adminUser: { select: { username: true } } },
      orderBy: { id: 'desc' }, skip: (+current - 1) * +pageSize, take: +pageSize }),
  ]);
  res.json({ code: 0, data: { total, rows: rows.map((r) => ({ ...r, id: r.id.toString(), adminId: r.adminId.toString() })) } });
});

// 本地存储静态访问（local 驱动的公网直链：/uploads/<key>）
app.use('/uploads', express.static(UPLOAD_ROOT, { fallthrough: false, maxAge: '7d' }));

// 渠道管理 / 模型目录 / 站点设置 / 对象存储
registerChannelRoutes(app, { prisma, auth, requireRole, writeAudit });
registerModelRoutes(app, { prisma, auth, requireRole, writeAudit });
registerSettingRoutes(app, { prisma, auth, requireRole, writeAudit });
registerStorageRoutes(app, { prisma, auth, requireRole, writeAudit });
const userAuth = createUserAuth({ prisma, jwtSecret: JWT_SECRET });
registerAuthRoutes(app, { prisma, JWT_SECRET });
registerGatewayRoutes(app, { prisma, userAuth });
registerFinance(app, { prisma, auth, requireRole });
registerOperations(app, { prisma, auth, requireRole });
registerPayments(app, { prisma, auth, requireRole, userAuth, writeAudit });

// 过期上传清理（参考图默认 7 天；每 30 分钟扫一次）
const sweepExpiredUploads = async () => {
  try {
    const expired = await prisma.upload.findMany({ where: { expiresAt: { lt: new Date() } }, take: 200 });
    for (const rec of expired) {
      const ch = rec.channelId ? await prisma.storageChannel.findUnique({ where: { id: rec.channelId } }) : null;
      const { deleteObject } = await import('./lib/storage.js');
      await deleteObject(ch || { type: 'local' }, rec.key).catch(() => {});
      await prisma.upload.delete({ where: { id: rec.id } }).catch(() => {});
    }
  } catch (e) {
    console.error('sweep uploads failed', e.message);
  }
};
setInterval(sweepExpiredUploads, 30 * 60 * 1000).unref();

app.listen(PORT, () => console.log(`spgf-api listening on :${PORT}`));
