import { fileTypeFromBuffer } from 'file-type';
import { ALLOWED_MIME, SIZE_LIMITS, kindOf } from './storage.js';

export const policyKey = 'storage.references';
const MB = 1024 * 1024;
export const maximumMB = Object.fromEntries(
  Object.entries(SIZE_LIMITS).map(([kind, bytes]) => [kind, bytes / MB])
);
export const formats = Object.fromEntries(
  Object.entries(ALLOWED_MIME).map(([mime, ext]) => [ext, kindOf(mime)])
);
const defaults = { days: 7, limits: maximumMB, extensions: Object.keys(formats) };

export async function loadPolicy(db) {
  const saved = await db.setting.findUnique({ where: { key: policyKey } });
  return saved?.value ?? defaults;
}

export function parsePolicy(body) {
  const { days, limits, extensions } = body ?? {};
  if (!Number.isSafeInteger(days) || days < 1 || !Number.isFinite(+new Date(Date.now() + days * 86400000))) return null;
  if (!Array.isArray(extensions) || !extensions.length || extensions.some((ext) =>
    typeof ext !== 'string' || !Object.hasOwn(formats, ext))) return null;
  const sizes = {};
  for (const [kind, max] of Object.entries(maximumMB)) {
    const value = limits?.[kind];
    if (!Number.isInteger(value) || value < 1 || value > max) return null;
    sizes[kind] = value;
  }
  return { days, limits: sizes, extensions: [...new Set(extensions)] };
}

export async function inspectUpload(file, policy) {
  const detected = await fileTypeFromBuffer(file.buffer).catch(() => null);
  const raw = detected?.mime.split(';')[0];
  const mime = raw === 'audio/x-m4a' ? 'audio/mp4' : raw;
  const ext = ALLOWED_MIME[mime];
  if (!ext || !policy.extensions.includes(ext)) {
    return { status: 415, message: '文件格式无法识别或未开放' };
  }
  if (file.mimetype !== 'application/octet-stream' && ALLOWED_MIME[file.mimetype] !== ext) {
    return { status: 415, message: '文件内容与声明的格式不一致' };
  }
  const kind = kindOf(mime);
  if (file.size > policy.limits[kind] * MB) {
    return { status: 413, message: `文件超过 ${policy.limits[kind]} MB 限制` };
  }
  return { mime, ext, kind };
}
