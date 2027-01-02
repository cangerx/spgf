import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const genToken = (user, JWT_SECRET) =>
  jwt.sign({ sub: user.id.toString(), type: 'user', username: user.username || user.phone || user.email }, JWT_SECRET, { expiresIn: '30d' });

const fmtUser = (user) => ({
  id: user.id.toString(),
  username: user.username,
  phone: user.phone,
  email: user.email,
  nickname: user.nickname,
  avatarUrl: user.avatarUrl,
  memberTier: user.memberTier && { id: user.memberTier.id.toString(), name: user.memberTier.name, discount: Number(user.memberTier.discount) },
  createdAt: user.createdAt,
});

export default function registerAuthRoutes(app, { prisma, JWT_SECRET }) {
  // 注册：账号（用户名/手机号/邮箱）+ 密码
  app.post('/v1/auth/register', async (req, res) => {
    const { account, username, phone, email, password, nickname } = req.body || {};
    if (!password || password.length < 6) return res.status(400).json({ code: 'BAD_REQUEST', message: '密码至少 6 位' });
    const fields = { username, phone, email };
    if (!account && !fields.username && !fields.phone && !fields.email) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: '请填写用户名 / 手机号 / 邮箱任一项' });
    }
    if (account) {
      if (/^1\d{10}$/.test(account)) fields.phone = account;
      else if (/.+@.+\..+/.test(account)) fields.email = account;
      else fields.username = account;
    }
    const data = {
      username: fields.username || null,
      phone: fields.phone || null,
      email: fields.email || null,
      passwordHash: await bcrypt.hash(password, 10),
      nickname: nickname || fields.username || (fields.phone ? `用户${fields.phone.slice(-4)}` : '新用户'),
    };
    try {
      const user = await prisma.user.create({ data: { ...data, memberTier: undefined }, include: { memberTier: true } });
      const freeTier = await prisma.memberTier.findFirst({ where: { newApiGroup: 'default', enabled: true } });
      if (freeTier) await prisma.user.update({ where: { id: user.id }, data: { memberTierId: freeTier.id } });
      const final = await prisma.user.findUnique({ where: { id: user.id }, include: { memberTier: true } });
      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      res.json({ code: 0, data: { token: genToken(final, JWT_SECRET), user: fmtUser(final) } });
    } catch (e) {
      if (e.code === 'P2002') return res.status(409).json({ code: 'CONFLICT', message: '该账号已注册' });
      console.error('register failed', e.message);
      res.status(500).json({ code: 'INTERNAL', message: '注册失败' });
    }
  });

  // 登录：用户名 / 手机号 / 邮箱 + 密码
  app.post('/v1/auth/login', async (req, res) => {
    const { account, username, phone, email, password } = req.body || {};
    const key = account || username || phone || email;
    if (!key || !password) return res.status(400).json({ code: 'BAD_REQUEST', message: '请输入账号和密码' });
    const user = await prisma.user.findFirst({
      where: { OR: [{ username: key }, { phone: key }, { email: key }] },
      include: { memberTier: true },
    });
    if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ code: 'BAD_CREDENTIALS', message: '账号或密码错误' });
    }
    if (user.status !== 1) {
      return res.status(403).json({ code: 'USER_BANNED', message: user.banReason ? `账号已被封禁：${user.banReason}` : '账号已被封禁' });
    }
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    res.json({ code: 0, data: { token: genToken(user, JWT_SECRET), user: fmtUser(user) } });
  });

  // 当前用户信息
  app.get('/v1/auth/me', async (req, res) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ code: 'AUTH_REQUIRED', message: '未登录' });
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      if (payload.type !== 'user') throw new Error('not user');
      const user = await prisma.user.findUnique({ where: { id: BigInt(payload.sub) }, include: { memberTier: true } });
      if (!user || user.status !== 1) return res.status(401).json({ code: 'AUTH_INVALID', message: '账号不可用' });
      res.json({ code: 0, data: fmtUser(user) });
    } catch {
      res.status(401).json({ code: 'AUTH_INVALID', message: '登录已过期' });
    }
  });
}
