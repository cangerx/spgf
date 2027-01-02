import { formats, maximumMB, policyKey, loadPolicy, parsePolicy, inspectUpload } from '../lib/upload-policy.js';
import crypto from 'node:crypto';
import multer from 'multer';
import { encryptSecret, decryptSecret, maskKey } from '../lib/secrets.js';
import {
  removeUpload,
  SIZE_LIMITS,
  kindOf,
  putObject,
  deleteObject,
  testStorageChannel,
} from '../lib/storage.js';

const parseFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: SIZE_LIMITS.video }, defParamCharset: 'utf8' }).single('file');
const bad = (res, message, status = 400) => res.status(status).json({ code: 'STORAGE_ERROR', message });
const validId = (value) => typeof value === 'string' && /^[1-9]\d{0,17}$/.test(value);
const upload = (req, res, next) => parseFile(req, res, (error) => {
  if (!error) return next();
  if (error.code === 'LIMIT_FILE_SIZE') return bad(res, '文件超过 200 MB 限制', 413);
  return bad(res, '请使用 file 字段上传单个文件');
});

const PURPOSES = ['references', 'generated', 'audit-evidence'];

const fmtChannel = (c) => {
  const plain = c.secretKeyEnc ? decryptSecret(c.secretKeyEnc) : null;
  return {
    id: c.id.toString(),
    name: c.name,
    type: c.type,
    endpoint: c.endpoint,
    region: c.region,
    bucket: c.bucket,
    accessKeyId: c.accessKeyId,
    secretKeyMasked: plain ? maskKey(plain) : '',
    hasSecretKey: !!plain,
    publicBaseUrl: c.publicBaseUrl,
    isDefault: c.isDefault,
    status: c.status,
    remark: c.remark,
    lastTestAt: c.lastTestAt,
    lastTestOk: c.lastTestOk,
    lastTestMsg: c.lastTestMsg,
    createdAt: c.createdAt,
  };
};

export default function registerStorageRoutes(app, { prisma, auth, requireRole, writeAudit, userAuth }) {
  const loadDefaultChannel = async () => {
    const ch =
      (await prisma.storageChannel.findFirst({ where: { isDefault: true, status: 1 } })) ||
      (await prisma.storageChannel.findFirst({ where: { status: 1 }, orderBy: { id: 'asc' } }));
    if (ch) return ch;
    if (await prisma.storageChannel.count()) return null;
    return { id: null, type: 'local', name: '本地存储' };
  };

  // ---------- 管理端：存储渠道 ----------
  app.get('/api/admin/storage/channels', auth, async (_req, res) => {
    const rows = await prisma.storageChannel.findMany({ orderBy: [{ isDefault: 'desc' }, { id: 'asc' }] });
    res.json({ code: 0, data: rows.map(fmtChannel) });
  });

  app.post('/api/admin/storage/channels', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const { name, type = 's3', endpoint, region, bucket, accessKeyId, secretKey, publicBaseUrl, isDefault, status = 1, remark } = req.body || {};
    if (!name) return res.status(400).json({ code: 'BAD_REQUEST', message: '渠道名称必填' });
    if (!['s3', 'local'].includes(type)) return res.status(400).json({ code: 'BAD_REQUEST', message: '不支持的存储类型' });
    const ch = await prisma.storageChannel.create({
      data: {
        name,
        type,
        endpoint: endpoint || null,
        region: region || 'auto',
        bucket: bucket || null,
        accessKeyId: accessKeyId || null,
        secretKeyEnc: encryptSecret(secretKey),
        publicBaseUrl: publicBaseUrl || null,
        isDefault: !!isDefault,
        status: Number(status),
        remark: remark || null,
      },
    });
    if (ch.isDefault) await prisma.storageChannel.updateMany({ where: { id: { not: ch.id } }, data: { isDefault: false } });
    await writeAudit(req, 'storage.channel.create', 'storage', ch.id, { name, type });
    res.json({ code: 0, data: fmtChannel(ch) });
  });

  app.put('/api/admin/storage/channels/:id', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    const { name, type, endpoint, region, bucket, accessKeyId, secretKey, publicBaseUrl, isDefault, status, remark } = req.body || {};
    const data = {};
    for (const [k, v] of Object.entries({ name, type, endpoint, region, bucket, accessKeyId, publicBaseUrl, remark })) {
      if (v !== undefined) data[k] = v;
    }
    if (type !== undefined && !['s3', 'local'].includes(type)) return bad(res, '存储类型无效');
    const previous = await prisma.storageChannel.findUnique({ where: { id } });
    if (!previous) return bad(res, '渠道不存在', 404);
    if (['type', 'endpoint', 'bucket', 'publicBaseUrl'].some((key) =>
      data[key] !== undefined && (data[key] || null) !== (previous[key] || null)) &&
      await prisma.upload.findFirst({ where: { channelId: id } })) {
      return bad(res, '已有文件引用该渠道，如需更换地址或存储桶，请新建渠道', 409);
    }
    if (status !== undefined) data.status = Number(status);
    if (isDefault !== undefined) data.isDefault = !!isDefault;
    if (secretKey) data.secretKeyEnc = encryptSecret(secretKey);
    const ch = await prisma.storageChannel.update({ where: { id }, data });
    if (ch.isDefault) await prisma.storageChannel.updateMany({ where: { id: { not: ch.id } }, data: { isDefault: false } });
    await writeAudit(req, 'storage.channel.update', 'storage', id, { name: ch.name });
    res.json({ code: 0, data: fmtChannel(ch) });
  });

  app.post('/api/admin/storage/channels/:id/default', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    await prisma.storageChannel.updateMany({ where: { id: { not: id } }, data: { isDefault: false } });
    await prisma.storageChannel.update({ where: { id }, data: { isDefault: true, status: 1 } });
    await writeAudit(req, 'storage.channel.default', 'storage', id, {});
    res.json({ code: 0, data: { ok: true } });
  });

  app.delete('/api/admin/storage/channels/:id', auth, requireRole('superadmin'), async (req, res) => {
    const id = BigInt(req.params.id);
    if (await prisma.upload.findFirst({ where: { channelId: id } })) {
      return bad(res, '渠道仍有文件，请先清理文件或停用渠道', 409);
    }
    await prisma.storageChannel.delete({ where: { id } });
    await writeAudit(req, 'storage.channel.delete', 'storage', id, {});
    res.json({ code: 0, data: { ok: true } });
  });

  app.post('/api/admin/storage/channels/:id/test', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    const ch = await prisma.storageChannel.findUnique({ where: { id } });
    if (!ch) return res.status(404).json({ code: 'NOT_FOUND', message: '渠道不存在' });
    const result = await testStorageChannel(ch);
    const updated = await prisma.storageChannel.update({
      where: { id },
      data: { lastTestAt: new Date(), lastTestOk: result.ok, lastTestMsg: result.msg },
    });
    res.json({ code: 0, data: { ok: result.ok, msg: result.msg, channel: fmtChannel(updated) } });
  });

  const readPolicy = async (_, res) => {
    res.json({ code: 0, data: { ...await loadPolicy(prisma), formats, maximumMB } });
  };
  app.get('/api/admin/storage/policy', auth, readPolicy);
  app.get('/v1/uploads/policy', userAuth, readPolicy);
  app.put('/api/admin/storage/policy', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const value = parsePolicy(req.body);
    if (!value) return bad(res, '请检查文件格式、大小上限和保留天数');
    const before = await loadPolicy(prisma);
    await prisma.setting.upsert({ where: { key: policyKey }, create: { key: policyKey, value }, update: { value } });
    await writeAudit(req, 'storage.policy.update', 'storage', policyKey, { before, after: value });
    res.json({ code: 0, data: value });
  });

  app.get('/api/admin/uploads', auth, async (req, res) => {
    const { current = '1', pageSize = '20', purpose, filename, kind, channelId, uploaderId, state } = req.query;
    if (![current, pageSize].every((v) => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)) ||
        +pageSize > 100 || (purpose && !PURPOSES.includes(purpose)) ||
        (filename && typeof filename !== 'string') ||
        (kind && !['image', 'video', 'audio'].includes(kind)) ||
        (channelId && channelId !== 'local' && !validId(channelId)) ||
        (uploaderId && !validId(uploaderId)) ||
        (state && !['active', 'expired'].includes(state))) return bad(res, '查询条件无效');
    const now = new Date();
    const where = {
      ...(purpose && { purpose }),
      ...(filename && { filename: { contains: filename, mode: 'insensitive' } }),
      ...(kind && { mime: { startsWith: `${kind}/` } }),
      ...(channelId && { channelId: channelId === 'local' ? null : BigInt(channelId) }),
      ...(uploaderId && { uploaderId: BigInt(uploaderId) }),
      ...(state === 'expired' && { expiresAt: { lte: now } }),
      ...(state === 'active' && { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }),
    };
    const [summary, rows] = await prisma.$transaction([
      prisma.upload.aggregate({ where, _count: true, _sum: { size: true } }),
      prisma.upload.findMany({
        where, orderBy: { id: 'desc' },
        skip: (+current - 1) * +pageSize, take: +pageSize,
      }),
    ]);
    res.json({ code: 0, data: {
      total: summary._count, bytes: summary._sum.size ?? 0,
      rows: rows.map((u) => ({
        ...u, id: String(u.id), channelId: u.channelId?.toString() ?? null,
        uploaderId: u.uploaderId?.toString() ?? null, kind: kindOf(u.mime ?? ''),
        expired: !!u.expiresAt && u.expiresAt <= now,
      })),
    } });
  });

  app.delete('/api/admin/uploads/:id', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    if (!validId(req.params.id)) return bad(res, '记录编号无效');
    const id = BigInt(req.params.id);
    const rec = await prisma.upload.findUnique({ where: { id } });
    if (!rec) return bad(res, '记录不存在', 404);
    try {
      await removeUpload(prisma, rec);
    } catch {
      return bad(res, '文件清理失败，已保留记录，请检查原渠道后重试', 502);
    }
    await writeAudit(req, 'upload.delete', 'upload', id, { key: rec.key });
    res.json({ code: 0, data: { ok: true } });
  });

  app.post('/v1/uploads', userAuth, upload, async (req, res) => {
    const file = req.file;
    if (!file) return bad(res, '缺少文件字段 file');
    if (req.body.purpose !== undefined && req.body.purpose !== 'references') {
      return bad(res, '用户上传仅支持参考素材');
    }
    const policy = await loadPolicy(prisma);
    const info = await inspectUpload(file, policy);
    if (info.status) return bad(res, info.message, info.status);
    const ch = await loadDefaultChannel();
    if (!ch) return bad(res, '存储渠道均已停用', 503);
    const uploaderId = req.user.id;
    const month = new Date().toISOString().slice(0, 7).replace('-', '/');
    const key = `references/${month}/u${uploaderId}/${crypto.randomUUID()}.${info.ext}`;
    const expiresAt = new Date(Date.now() + policy.days * 86400000);
    let url;
    try {
      url = await putObject(ch, key, file.buffer, info.mime);
      const rec = await prisma.upload.create({
        data: {
          channelId: ch.id, uploaderId, key, url, expiresAt,
          filename: file.originalname, mime: info.mime,
          size: file.size, purpose: 'references',
        },
      });
      res.json({ code: 0, data: {
        id: String(rec.id), url, key, expiresAt, kind: info.kind,
        filename: rec.filename, size: rec.size, mime: rec.mime, purpose: rec.purpose,
      } });
    } catch (error) {
      if (url) await deleteObject(ch, key).catch(() => console.error('上传回滚失败', key));
      console.error('upload failed', error.message);
      return bad(res, '上传失败，请检查存储渠道或稍后重试', 502);
    }
  });
}
