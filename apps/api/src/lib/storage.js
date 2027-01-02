import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AwsClient } from 'aws4fetch';
import { decryptSecret } from './secrets.js';

export const UPLOAD_ROOT = process.env.UPLOAD_DIR || path.join(process.cwd(), 'storage');
export const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

export const ALLOWED_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
};

// 按素材类型的体积上限（字节）
export const SIZE_LIMITS = {
  image: 10 * 1024 * 1024,
  video: 200 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
};

export const kindOf = (mime) =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'other';

const s3Client = (ch) =>
  new AwsClient({
    accessKeyId: ch.accessKeyId,
    secretAccessKey: decryptSecret(ch.secretKeyEnc),
    region: ch.region || 'auto',
    service: 's3',
  });

const stripSlash = (s) => String(s || '').replace(/\/+$/, '');

export const objectUrl = (ch, key) => {
  if (ch.type === 'local') return `${PUBLIC_BASE}/uploads/${key}`;
  if (ch.publicBaseUrl) return `${stripSlash(ch.publicBaseUrl)}/${key}`;
  return `${stripSlash(ch.endpoint)}/${ch.bucket}/${key}`;
};

const s3Target = (ch, key) => `${stripSlash(ch.endpoint)}/${ch.bucket}/${key}`;

export async function putObject(ch, key, buffer, mime) {
  if (ch.type === 'local') {
    const file = path.join(UPLOAD_ROOT, key);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, buffer);
    return objectUrl(ch, key);
  }
  const res = await s3Client(ch).fetch(s3Target(ch, key), {
    method: 'PUT',
    body: buffer,
    headers: { 'Content-Type': mime || 'application/octet-stream' },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`S3 PUT ${res.status}: ${text.slice(0, 200)}`);
  }
  return objectUrl(ch, key);
}

export async function deleteObject(ch, key) {
  if (ch.type === 'local') {
    const file = path.join(UPLOAD_ROOT, key);
    await fs.promises.rm(file, { force: true });
    return;
  }
  const res = await s3Client(ch).fetch(s3Target(ch, key), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) {
    throw new Error(`S3 DELETE ${res.status}`);
  }
}

// channelId 为空表示当初写入本地磁盘，不能用当前默认渠道替代。
export async function originalChannel(db, record) {
  return record.channelId == null
    ? { type: 'local' }
    : db.storageChannel.findUniqueOrThrow({ where: { id: record.channelId } });
}

export async function removeUpload(db, record) {
  const channel = await originalChannel(db, record);
  await deleteObject(channel, record.key);
  await db.upload.deleteMany({ where: { id: record.id } });
}

// 每轮沿 ID 向后扫描，避免持续失败的旧记录占满整批。
let lastScannedId = 0n;
export async function sweepExpiredUploads(db) {
  const expired = await db.upload.findMany({
    where: { expiresAt: { lte: new Date() }, id: { gt: lastScannedId } },
    orderBy: { id: 'asc' },
    take: 200,
  });
  lastScannedId = expired.length === 200 ? expired.at(-1).id : 0n;
  for (const record of expired) {
    try {
      await removeUpload(db, record);
    } catch (error) {
      console.error('过期素材清理失败，保留记录', String(record.id), error.message);
    }
  }
}

export async function testStorageChannel(ch) {
  if (ch.type === 's3' && (!ch.endpoint || !ch.bucket || !ch.accessKeyId || !ch.secretKeyEnc)) {
    return { ok: false, msg: 'Endpoint / Bucket / AccessKey / SecretKey 需填写完整' };
  }
  const token = randomUUID();
  const key = `references/_check_${token}.txt`;
  let written = false;
  let result;
  try {
    const url = await putObject(ch, key, Buffer.from(token), 'text/plain');
    written = true;
    if (ch.type === 'local') {
      const value = await fs.promises.readFile(path.join(UPLOAD_ROOT, key), 'utf8');
      if (value !== token) throw Error();
      result = { ok: true, msg: '本地写入、读取与删除通过，未验证外网访问' };
    } else {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!response.ok || !response.body) throw Error();
      let received = 0;
      for await (const part of response.body) {
        if (!Buffer.from(part).equals(Buffer.from(token.slice(received, received + part.length)))) throw Error();
        received += part.length;
      }
      if (received !== token.length) throw Error();
      result = { ok: true, msg: 'S3 写入、匿名读取与删除通过' };
    }
  } catch {
    result = { ok: false, msg: written ? '读取校验失败，请检查公开域名与读权限' : '写入失败，请检查渠道配置与写权限' };
  } finally {
    if (written) {
      try {
        await deleteObject(ch, key);
      } catch {
        result = { ok: false, msg: `测试文件清理失败，请检查删除权限：${key}` };
      }
    }
  }
  return result;
}
