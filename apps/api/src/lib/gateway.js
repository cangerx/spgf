import jwt from 'jsonwebtoken';
import { decryptSecret } from './secrets.js';

// ---------- 主站用户鉴权 ----------
export function createUserAuth({ prisma, jwtSecret }) {
  const userAuth = async (req, res, next) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ code: 'AUTH_REQUIRED', message: '未登录' });
    let payload;
    try {
      payload = jwt.verify(token, jwtSecret);
    } catch {
      return res.status(401).json({ code: 'AUTH_INVALID', message: '登录已过期' });
    }
    if (payload.type !== 'user') return res.status(401).json({ code: 'AUTH_INVALID', message: '请使用主站账号登录' });
    const user = await prisma.user.findUnique({ where: { id: BigInt(payload.sub) }, include: { memberTier: true } });
    if (!user || user.status !== 1) return res.status(401).json({ code: 'USER_FORBIDDEN', message: '账号不可用' });
    req.user = user;
    next();
  };
  return userAuth;
}

// ---------- 模型 → 上游渠道解析（主渠道优先，主渠道不可用自动落到备用） ----------
export async function pickChannelForModel(prisma, modelKey) {
  const model = await prisma.model.findFirst({
    where: { modelKey, status: 1 },
    include: { channels: { where: { enabled: true, channel: { status: 1 } }, orderBy: [{ priority: 'asc' }, { id: 'asc' }], include: { channel: true } } },
  });
  if (!model) return { error: 'MODEL_NOT_FOUND', message: `模型 ${modelKey} 不存在或已下架` };
  if (!model.channels.length) return { error: 'MODEL_NO_CHANNEL', message: `模型 ${modelKey} 暂无可用渠道` };
  return { model };
}

export const upstreamBase = (channel) => (channel.baseUrl || '').replace(/\/+$/, '');
export const upstreamKey = (channel) => (channel.apiKeyEnc ? decryptSecret(channel.apiKeyEnc) : '');
export const upstreamHeaders = (channel) => ({ Authorization: `Bearer ${upstreamKey(channel)}` });

// ---------- 上游转发 ----------
export async function forwardJson(channel, path, { method = 'GET', body, headers = {}, signal, redirect } = {}) {
  const base = upstreamBase(channel);
  if (!base) throw new Error('渠道未配置 baseUrl');
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...upstreamHeaders(channel), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal, redirect,
  });
  return response;
}

// 把上游响应转换为 Express 响应（JSON 或字节流）
export async function pipeUpstream(response, res) {
  const contentType = response.headers.get('content-type') || 'application/json';
  res.status(response.status);
  if (contentType.includes('json') || contentType.includes('text')) {
    const text = await response.text();
    res.set('Content-Type', contentType);
    res.send(text);
    return;
  }
  const buf = Buffer.from(await response.arrayBuffer());
  res.set('Content-Type', contentType);
  if (response.headers.get('content-length')) res.set('Content-Length', response.headers.get('content-length'));
  res.send(buf);
}

// SSE / 大响应流式透传
export async function streamUpstream(response, res) {
  res.status(response.status);
  const ct = response.headers.get('content-type');
  if (ct) res.set('Content-Type', ct);
  res.flushHeaders();
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
  } catch {
    // 上游中断
  }
  res.end();
}
