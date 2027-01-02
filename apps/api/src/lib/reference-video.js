import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, unlink, rmdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import probe from '@ffprobe-installer/ffprobe';
import { Prisma } from '@prisma/client';
import { UPLOAD_ROOT, objectUrl } from './storage.js';
const run = promisify(execFile);
const videoField =
  /^(?:(?:reference|ref|input|source)[_-]?)?videos?(?:[_-]?urls?)?(?:\[\d*\])?$/i;
const limit = 200 * 1024 * 1024;
async function duration(bytes) {
  if (!bytes?.length || bytes.length > limit) throw Error();
  const dir = await mkdtemp(join(tmpdir(), 'spgf-video-'));
  const file = join(dir, 'clip');
  try {
    await writeFile(file, bytes, { mode: 0o600 });
    const { stdout } = await run(
      probe.path,
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-format_whitelist',
        'mov,matroska,webm,avi,mpeg,mpegts,flv',
        '-select_streams',
        'V:0',
        '-show_entries',
        'stream=duration,codec_type:format=duration',
        '-of',
        'json',
        file,
      ],
      { timeout: 15000, maxBuffer: 65536 }
    );
    const { streams, format } = JSON.parse(stdout);
    if (streams?.[0]?.codec_type !== 'video') throw Error();
    const value = new Prisma.Decimal(streams[0].duration ?? format.duration);
    if (!value.isFinite() || !value.gt(0)) throw Error();
    return value.toString();
  } finally {
    await unlink(file).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
}
async function resolve(db, input, userId) {
  const url =
    typeof input === 'string'
      ? input
      : input?.video_url?.url ?? input?.video_url ?? input?.url;
  if (typeof url !== 'string') throw Error();
  if (/^data:video\/[\w.+-]+;base64,/i.test(url))
    return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  // Only fetch objects registered by our storage service, never arbitrary request URLs.
  const record = await db.upload.findFirst({
    where: {
      url,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  });
  if (
    !record ||
    record.size > limit ||
    (record.uploaderId != null && record.uploaderId !== userId) ||
    !record.channelId
  )
    throw Error();
  const channel = await db.storageChannel.findUniqueOrThrow({
    where: { id: record.channelId },
  });
  if (objectUrl(channel, record.key) !== url || record.key.includes('..'))
    throw Error();
  if (channel.type === 'local') return readFile(join(UPLOAD_ROOT, record.key));
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw Error();
  const chunks = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > limit) throw Error();
    chunks.push(part);
  }
  if (size !== record.size) throw Error();
  return Buffer.concat(chunks);
}
export async function videoSeconds(db, req) {
  const clips = [];
  for (const f of req.files ?? []) {
    if (
      videoField.test(f.fieldname) ||
      f.mimetype.startsWith('video/') ||
      /\.(mp4|m4v|mov|mkv|webm|avi|mpeg|flv)$/i.test(f.originalname)
    )
      clips.push(await duration(f.buffer));
  }
  async function visit(node) {
    if (Array.isArray(node)) {
      for (const v of node) await visit(v);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (
      ['video', 'video_url', 'input_video', 'reference_video'].includes(
        node.type
      ) &&
      (node.video_url || node.url)
    ) {
      clips.push(await duration(await resolve(db, node, req.user.id)));
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (videoField.test(key) && value != null && value !== '') {
        const list =
          typeof value === 'string' && value.trim().startsWith('[')
            ? JSON.parse(value)
            : value;
        for (const v of Array.isArray(list) ? list : [list])
          clips.push(await duration(await resolve(db, v, req.user.id)));
      } else await visit(value);
    }
  }
  await visit(req.body);
  return clips;
}
