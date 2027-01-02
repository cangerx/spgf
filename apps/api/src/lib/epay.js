import crypto from 'node:crypto';

// Epay / 易支付 MD5 签名：非空参数按 ASCII 升序 k=v 拼接，末尾直接追加密钥，取小写 MD5。
export function epaySign(params, key) {
  if (typeof key !== 'string' || !key) throw new Error('商户密钥未配置');
  const keys = Object.keys(params)
    .filter((k) => /^[\w.-]{1,64}$/.test(k))
    .filter((k) => k !== 'sign' && k !== 'sign_type')
    .filter(
      (k) => params[k] !== undefined && params[k] !== null && params[k] !== ''
    )
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const text = keys.map((k) => `${k}=${params[k]}`).join('&') + key;
  return crypto.createHash('md5').update(text, 'utf8').digest('hex');
}

export function epayVerify(params, key) {
  const sign = params.sign;
  if (typeof sign !== 'string' || !/^[a-fA-F0-9]{32}$/.test(sign)) return false;
  if (
    params.sign_type !== undefined &&
    String(params.sign_type).toUpperCase() !== 'MD5'
  )
    return false;
  const expected = epaySign(params, key);
  const a = Buffer.from(sign.toLowerCase(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function submitParams({
  pid,
  key,
  outTradeNo,
  amount,
  name,
  notifyUrl,
  returnUrl,
  type,
  sitename,
  clientip,
  param,
}) {
  const params = {
    pid,
    type,
    out_trade_no: outTradeNo,
    name,
    money: Number(amount).toFixed(2),
    notify_url: notifyUrl,
    return_url: returnUrl,
    sitename,
    clientip,
    param,
    sign_type: 'MD5',
  };
  for (const k of Object.keys(params))
    if (params[k] === undefined || params[k] === '') delete params[k];
  params.sign = epaySign(params, key);
  return params;
}

export function uniqueOrderId() {
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(2, 14);
  return `SP${stamp}${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}
