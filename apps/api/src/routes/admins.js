import { Router } from 'express';
import bcrypt from 'bcryptjs';
export const adminRoles = ['superadmin', 'operator', 'support', 'finance'];
const select = {
  id: true,
  username: true,
  displayName: true,
  role: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
};
const plain = (r) => ({ ...r, id: String(r.id) });
const fail = (res, message, status = 400) =>
  res.status(status).json({ code: 'ADMIN_ERROR', message });
export default function registerAdmins(app, { prisma, auth, requireRole }) {
  const router = Router();
  app.use('/api/admin/admins', auth, requireRole('superadmin'), router);
  for (const logs of [false, true])
    router.get(logs ? '/logins' : '/', async (req, res) => {
      const {
        current = '1',
        pageSize = '20',
        username,
        role,
        status,
        success,
      } = req.query;
      if (
        ![current, pageSize].every(
          (v) => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)
        ) ||
        +pageSize > 100
      )
        return fail(res, '分页参数无效');
      const where = username
        ? { username: { contains: String(username), mode: 'insensitive' } }
        : {};
      if (logs) {
        if (success !== undefined) where.success = success === 'true';
      } else {
        if (role) where.role = String(role);
        if (status === '0' || status === '1') where.status = Number(status);
      }
      const table = logs ? prisma.adminLoginLog : prisma.adminUser;
      const [total, rows] = await prisma.$transaction([
        table.count({ where }),
        table.findMany({
          where,
          select: logs ? undefined : select,
          orderBy: { id: 'desc' },
          skip: (+current - 1) * +pageSize,
          take: +pageSize,
        }),
      ]);
      res.json({ code: 0, data: { total, rows: rows.map(plain) } });
    });
  router.post('/', async (req, res) => {
    const {
      id,
      username,
      displayName = '',
      role,
      status,
      password,
    } = req.body ?? {};
    if (id !== undefined && (typeof id !== 'string' || !/^\d{1,18}$/.test(id)))
      return fail(res, '账号编号无效');
    if (id && BigInt(id) === BigInt(req.admin.sub))
      return fail(res, '不能在这里修改本人账号');
    const reset = !!id && password !== undefined;
    if (
      !id &&
      (typeof username !== 'string' || !/^[a-zA-Z][\w.-]{2,31}$/.test(username))
    )
      return fail(res, '账号须为字母开头的 3 至 32 位字符');
    if (
      !reset &&
      (!adminRoles.includes(role) ||
        ![0, 1].includes(status) ||
        typeof displayName !== 'string' ||
        displayName.length > 40)
    )
      return fail(res, '请检查角色、状态和姓名');
    const data = reset
      ? {}
      : { displayName: displayName.trim() || null, status, role };
    if (!id || reset) {
      if (
        typeof password !== 'string' ||
        password.trim().length < 12 ||
        Buffer.byteLength(password) > 72
      )
        return fail(res, '密码至少 12 个字符，最多 72 字节');
      data.passwordHash = await bcrypt.hash(password, 12);
    }
    const saved = await prisma.$transaction(async (tx) => {
      // Serialize role changes and re-check the acting administrator after acquiring the lock.
      await tx.$executeRaw`LOCK TABLE admin_users IN SHARE ROW EXCLUSIVE MODE`;
      const actor = await tx.adminUser.findUnique({
        where: { id: BigInt(req.admin.sub) },
      });
      if (
        actor?.status !== 1 ||
        actor.role !== 'superadmin' ||
        actor.sessionVersion !== (req.admin.version ?? 0)
      )
        return null;
      const where = id ? { id: BigInt(id) } : undefined;
      const before = id
        ? await tx.adminUser.findUniqueOrThrow({ where, select })
        : null;
      if (id && (reset || before.status !== status || before.role !== role))
        data.sessionVersion = { increment: 1 };
      const after = id
        ? await tx.adminUser.update({ where, data, select })
        : await tx.adminUser.create({ data: { username, ...data }, select });
      const detail = JSON.parse(
        JSON.stringify({ before: before && plain(before), after: plain(after) })
      );
      await tx.auditLog.create({
        data: {
          adminId: actor.id,
          action: reset
            ? 'admin.reset_password'
            : id
            ? 'admin.update'
            : 'admin.create',
          targetType: 'admin',
          targetId: String(after.id),
          ip: req.ip,
          detail,
        },
      });
      return plain(after);
    });
    if (!saved) return fail(res, '请重新登录', 401);
    res.json({ code: 0, data: saved });
  });
  router.use((err, req, res, next) => {
    if (err.code === 'P2002') return fail(res, '账号已存在', 409);
    if (err.code === 'P2025') return fail(res, '账号不存在', 404);
    next(err);
  });
}
