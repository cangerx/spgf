import { Router } from 'express';
import { gateReview, normalize } from '../lib/moderation.js';
import { forwardJson, streamUpstream } from '../lib/gateway.js';

const send = (res, data) => res.json({ code: 0, data: JSON.parse(JSON.stringify(data,
  (_, value) => typeof value === 'bigint' ? String(value) : value)) });
const bad = (res, message, status = 400) => res.status(status).json({ code: 'REVIEW_ERROR', message });
const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,17}$/.test(id);

export default function registerModeration(app, { prisma, auth, requireRole, userAuth, writeAudit }) {
  const router = Router();
  app.use('/api/admin/moderation', auth, requireRole('superadmin', 'operator'), router);
  router.get('/keywords', async (_, res) => {
    send(res, await prisma.bannedKeyword.findMany({ orderBy: { id: 'desc' } }));
  });
  router.post('/keywords', async (req, res) => {
    const word = typeof req.body?.word === 'string' && normalize(req.body.word);
    if (!word) return bad(res, '请填写敏感词');
    try {
      const row = await prisma.bannedKeyword.create({ data: { word } });
      await writeAudit(req, 'keyword.create', 'keyword', row.id, { word });
      send(res, row);
    } catch (e) {
      if (e.code === 'P2002') return bad(res, '敏感词已存在', 409);
      throw e;
    }
  });
  router.param('id', (req, res, next, id) => validId(id) ? next() : bad(res, '编号无效'));
  router.put('/keywords/:id', async (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') return bad(res, '状态无效');
    const id = BigInt(req.params.id);
    const result = await prisma.bannedKeyword.updateMany({ where: { id }, data: { enabled } });
    if (!result.count) return bad(res, '敏感词不存在', 404);
    await writeAudit(req, 'keyword.update', 'keyword', id, { enabled });
    send(res, { enabled });
  });
  router.delete('/keywords/:id', async (req, res) => {
    const id = BigInt(req.params.id);
    const row = await prisma.bannedKeyword.findUnique({ where: { id } });
    if (!row) return bad(res, '敏感词不存在', 404);
    await prisma.bannedKeyword.delete({ where: { id } });
    await writeAudit(req, 'keyword.delete', 'keyword', id, { word: row.word });
    send(res, { ok: true });
  });
  router.get('/queue', async (req, res) => {
    const { current = '1', pageSize = '20', status, kind, userId, taskId } = req.query;
    if (![current, pageSize].every(v => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)) ||
      +pageSize > 100 || (userId && !validId(userId)) || (taskId && typeof taskId !== 'string') ||
      (status && !['pending','approved','rejected','blocked'].includes(status)) ||
      (kind && !['image','video','chat'].includes(kind))) return bad(res, '筛选条件无效');
    const where = {
      ...(status && { status }), ...(kind && { kind }), ...(taskId && { taskId }),
      ...(userId && { userId: BigInt(userId) }),
    };
    const [total, rows] = await prisma.$transaction([
      prisma.contentReview.count({ where }),
      prisma.contentReview.findMany({
        where, omit: { result: true }, orderBy: { id: 'desc' },
        skip: (+current - 1) * +pageSize, take: +pageSize,
      }),
    ]);
    send(res, { total, rows, automatic: !!process.env.MODERATION_URL });
  });
  router.get('/queue/:id', async (req, res) => {
    const row = await prisma.contentReview.findUnique({ where: { id: BigInt(req.params.id) } });
    if (!row) return bad(res, '记录不存在', 404);
    send(res, row);
  });
  router.get('/queue/:id/video', async (req, res) => {
    const row = await prisma.contentReview.findUnique({ where: { id: BigInt(req.params.id) } });
    if (!row?.taskId || row.kind !== 'video') return bad(res, '没有视频', 404);
    const task = await prisma.generationTask.findUnique({ where: { id: row.taskId } });
    if (!task?.upstreamId || !task.channelId) return bad(res, '缺少预览地址', 404);
    const channel = await prisma.channel.findUnique({ where: { id: task.channelId } });
    if (!channel) return bad(res, '渠道不存在', 404);
    try {
      const up = await forwardJson(channel, '/v1/videos/' + encodeURIComponent(task.upstreamId) + '/content');
      if (!up.ok) return bad(res, '上游暂时无法预览', 502);
      await streamUpstream(up, res);
    } catch {
      if (!res.headersSent) bad(res, '预览失败', 502);
    }
  });
  router.post('/queue/:id/review', async (req, res) => {
    const id = BigInt(req.params.id);
    const { status, reason } = req.body ?? {};
    if (!['approved', 'rejected'].includes(status) || typeof reason !== 'string' || !reason.trim())
      return bad(res, '请选择审核结论并填写原因');
    const reviewerId = BigInt(req.admin.sub);
    const changed = await prisma.$transaction(async tx => {
      const updated = await tx.contentReview.updateMany({
        where: { id, status: 'pending' },
        data: { status, reason: reason.trim(), reviewerId, reviewedAt: new Date() },
      });
      if (!updated.count) return false;
      await tx.auditLog.create({ data: {
        adminId: reviewerId, ip: req.ip, action: 'content.' + status,
        targetType: 'review', targetId: String(id), detail: { before: 'pending', status, reason: reason.trim() },
      } });
      return true;
    });
    if (!changed) return bad(res, '记录不存在或已处理，请刷新', 409);
    send(res, { status });
  });
  app.get('/v1/images/:id/result', userAuth, async (req, res) => {
    const review = await prisma.contentReview.findFirst({
      where: { taskId: req.params.id, userId: req.user.id, kind: 'image' },
    });
    if (!review) return bad(res, '记录不存在', 404);
    if (!gateReview(res, review)) res.json({ id: review.taskId, data: review.result });
  });
}
