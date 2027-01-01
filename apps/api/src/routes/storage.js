import crypto from 'node:crypto';
import multer from 'multer';
import { encryptSecret, decryptSecret, maskKey } from '../lib/secrets.js';
import {
  ALLOWED_MIME,
  SIZE_LIMITS,
  kindOf,
  putObject,
  deleteObject,
  testStorageChannel,
} from '../lib/storage.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } });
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

export default function registerStorageRoutes(app, { prisma, auth, requireRole, writeAudit }) {
  const loadDefaultChannel = async () => {
    const ch =
      (await prisma.storageChannel.findFirst({ where: { isDefault: true, status: 1 } })) ||
      (await prisma.storageChannel.findFirst({ where: { status: 1 }, orderBy: { id: 'asc' } }));
    return ch || { id: null, type: 'local', name: '本地存储' };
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

  // ---------- 管理端：上传记录 ----------
  app.get('/api/admin/uploads', auth, async (req, res) => {
    const { current = '1', pageSize = '20', purpose = '' } = req.query;
    const where = purpose ? { purpose } : {};
    const [total, rows] = await Promise.all([
      prisma.upload.count({ where }),
      prisma.upload.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (Number(current) - 1) * Number(pageSize),
        take: Number(pageSize),
      }),
    ]);
    res.json({
      code: 0,
      data: {
        total,
        rows: rows.map((u) => ({ ...u, id: u.id.toString(), channelId: u.channelId?.toString() ?? null, uploaderId: u.uploaderId?.toString() ?? null })),
      },
    });
  });

  app.delete('/api/admin/uploads/:id', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const id = BigInt(req.params.id);
    const rec = await prisma.upload.findUnique({ where: { id } });
    if (!rec) return res.status(404).json({ code: 'NOT_FOUND', message: '记录不存在' });
    const ch = rec.channelId ? await prisma.storageChannel.findUnique({ where: { id: rec.channelId } }) : await loadDefaultChannel();
    await deleteObject(ch, rec.key).catch(() => {});
    await prisma.upload.delete({ where: { id } });
    await writeAudit(req, 'upload.delete', 'upload', id, { key: rec.key });
    res.json({ code: 0, data: { ok: true } });
  });

  // ---------- 主站：上传接口（返回公网直链） ----------
  app.post('/v1/uploads', upload.single('file'), async (req, res) => {
    const file = req.file;
    if (!file) return res.status(400).json({ code: 'BAD_REQUEST', message: '缺少文件字段 file' });
    const ext = ALLOWED_MIME[file.mimetype];
    if (!ext) return res.status(415).json({ code: 'UNSUPPORTED_TYPE', message: `不支持的文件类型：${file.mimetype}` });
    const kind = kindOf(file.mimetype);
    if (file.size > (SIZE_LIMITS[kind] || 0)) {
      return res.status(413).json({ code: 'FILE_TOO_LARGE', message: `文件超过 ${Math.round(SIZE_LIMITS[kind] / 1024 / 1024)}MB 限制` });
    }
    const purpose = PURPOSES.includes(req.body?.purpose) ? req.body.purpose : 'references';
    const expiresInDays = Number(req.body?.expiresInDays || (purpose === 'references' ? 7 : 0));
    const now = new Date();
    const key = `${purpose}/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${crypto.randomBytes(8).toString('hex')}.${ext}`;
    try {
      const ch = await loadDefaultChannel();
      const url = await putObject(ch, key, file.buffer, file.mimetype);
      const rec = await prisma.upload.create({
        data: {
          channelId: ch.id,
          key,
          url,
          filename: file.originalname || null,
          mime: file.mimetype,
          size: file.size,
          purpose,
          expiresAt: expiresInDays > 0 ? new Date(Date.now() + expiresInDays * 86400 * 1000) : null,
        },
      });
      res.json({ code: 0, data: { id: rec.id.toString(), url, key, size: file.size, mime: file.mimetype, purpose } });
    } catch (e) {
      console.error('upload failed', e);
      res.status(500).json({ code: 'UPLOAD_FAILED', message: e.message });
    }
  });
}
