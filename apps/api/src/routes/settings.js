import { loadRiskSettings, riskKey, validRisk } from '../lib/risk.js';

// 站点基础信息设置（全局 key-value）
const SETTING_KEYS = [
  'siteName',
  'siteLogo',
  'siteDescription',
  'icp',
  'contactEmail',
  'contactWechat',
  'copyright',
  'announcement',
];

const DEFAULTS = {
  siteName: '视频工坊',
  siteLogo: '',
  siteDescription: 'AI 视频创作平台',
  icp: '',
  contactEmail: '',
  contactWechat: '',
  copyright: '© 2027 视频工坊',
  announcement: '',
};

const pick = (obj) => {
  const out = {};
  for (const k of SETTING_KEYS) out[k] = obj[k] ?? DEFAULTS[k];
  return out;
};

export default function registerSettingRoutes(app, { prisma, auth, requireRole, writeAudit }) {
  const loadAll = async () => {
    const rows = await prisma.setting.findMany({ where: { key: { in: SETTING_KEYS } } });
    const map = {};
    for (const r of rows) map[r.key] = r.value;
    return pick(map);
  };

  // 管理端：读取
  app.get('/api/admin/settings', auth, async (_req, res) => {
    res.json({ code: 0, data: await loadAll() });
  });

  // 权限由 /api/admin/settings 的统一中间件校验。
  app.get('/api/admin/settings/generation', async (_req, res) => {
    res.json({ code: 0, data: await loadRiskSettings(prisma) });
  });

  app.put('/api/admin/settings/generation', async (req, res) => {
    const value = req.body;
    if (!validRisk(value))
      return res.status(400).json({ code: 'BAD_REQUEST', message: '请填写完整策略，检查数值范围和开关状态' });
    await prisma.$transaction(async tx => {
      const before = await loadRiskSettings(tx);
      await tx.setting.upsert({
        where: { key: riskKey }, update: { value }, create: { key: riskKey, value },
      });
      await tx.auditLog.create({
        data: {
          adminId: BigInt(req.admin.sub), ip: req.ip, action: 'settings.generation.update',
          targetType: 'settings', targetId: riskKey, detail: { before, after: value },
        },
      });
    });
    res.json({ code: 0, data: value });
  });

  // 管理端：保存（整体覆盖，仅传上来的 key）
  app.put('/api/admin/settings', auth, requireRole('superadmin', 'operator'), async (req, res) => {
    const body = req.body || {};
    const entries = Object.entries(body).filter(([k]) => SETTING_KEYS.includes(k));
    if (!entries.length) return res.status(400).json({ code: 'BAD_REQUEST', message: '没有可保存的字段' });
    await prisma.$transaction(
      entries.map(([key, value]) =>
        prisma.setting.upsert({
          where: { key },
          update: { value },
          create: { key, value },
        }),
      ),
    );
    await writeAudit(req, 'settings.update', 'settings', 'site', Object.fromEntries(entries));
    res.json({ code: 0, data: await loadAll() });
  });

  // 主站公开读取（站点名称/logo/公告/联系方式等）
  app.get('/v1/site', async (_req, res) => {
    res.json({ code: 0, data: await loadAll() });
  });
}
