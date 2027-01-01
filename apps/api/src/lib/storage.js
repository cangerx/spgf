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
  if (!ch || ch.type === 'local') {
    const file = path.join(UPLOAD_ROOT, key);
    await fs.promises.rm(file, { force: true }).catch(() => {});
    return;
  }
  const res = await s3Client(ch).fetch(s3Target(ch, key), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) {
    throw new Error(`S3 DELETE ${res.status}`);
  }
}

export async function testStorageChannel(ch) {
  if (ch.type === 'local') {
    try {
      await fs.promises.mkdir(path.join(UPLOAD_ROOT, 'references'), { recursive: true });
      await fs.promises.access(UPLOAD_ROOT, fs.constants.W_OK);
      return { ok: true, msg: `本地存储可用（${UPLOAD_ROOT}）` };
    } catch (e) {
      return { ok: false, msg: `本地目录不可写：${e.message}` };
    }
  }
  if (!ch.endpoint || !ch.bucket || !ch.accessKeyId || !ch.secretKeyEnc) {
    return { ok: false, msg: 'Endpoint / Bucket / AccessKey / SecretKey 需填写完整' };
  }
  const testKey = `_healthcheck_${Date.now()}.txt`;
  try {
    await putObject(ch, testKey, Buffer.from('ok'), 'text/plain');
    await deleteObject(ch, testKey);
    return { ok: true, msg: 'S3 写入 / 删除测试通过' };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}
