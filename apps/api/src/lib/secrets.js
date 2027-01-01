import crypto from 'node:crypto';

// 渠道密钥 AES-256-GCM 加密；主密钥来自环境变量（缺省由 JWT_SECRET 派生，生产必须显式配置）
const MASTER = process.env.CHANNEL_KEY_SECRET || process.env.JWT_SECRET || 'dev-secret-change-me';
const KEY = crypto.createHash('sha256').update(MASTER).digest();

export function encryptSecret(plain) {
  if (!plain) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${enc.toString('base64')}`;
}

export function decryptSecret(enc) {
  if (!enc) return null;
  try {
    const [ivB64, tagB64, dataB64] = String(enc).split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// 脱敏展示：只露末 4 位
export function maskKey(plain) {
  if (!plain) return '';
  const s = String(plain);
  return s.length <= 8 ? '••••' : `••••${s.slice(-4)}`;
}
