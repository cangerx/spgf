export const riskKey = 'generationRisk';
const limits = {
  dailyLimit: 100000,
  concurrentLimit: 1000,
  maxVideoSeconds: 86400,
  submitTimeoutSeconds: 3600,
};
const defaults = {
  dailyLimit: 0,
  concurrentLimit: 0,
  maxVideoSeconds: 0,
  submitTimeoutSeconds: 0,
  failoverEnabled: false,
};

export function validRisk(value) {
  return typeof value?.failoverEnabled === 'boolean' &&
    Object.keys(value).every(key => Object.hasOwn(defaults, key)) &&
    Object.entries(limits).every(([key, max]) =>
      Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= max);
}

export async function loadRiskSettings(db) {
  const row = await db.setting.findUnique({ where: { key: riskKey } });
  return { ...defaults, ...row?.value };
}

export function beijingDayStart(now) {
  const offset = 8 * 3600000;
  return new Date(Math.floor((now.getTime() + offset) / 86400000) * 86400000 - offset);
}
