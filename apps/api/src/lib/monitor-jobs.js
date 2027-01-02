import { monitorBalances } from './channel-balance.js';
import { monitorChannels } from './channel-monitor.js';
import { financeReport } from './finance-report.js';

export const reconciliationKey = 'dailyReconciliation';
export function yesterday(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000 - 86400000).toISOString().slice(0, 10);
}

export async function reconcile(db, day, automatic) {
  const { rows } = await financeReport(db, { start: day, end: day, group: 'channel' }, true);
  // 留存核对时的快照。后续人工复核不会静默修改已保存的结果。
  const channels = rows.map(r => ({
    id: r.bucket, name: r.channel, tasks: r.tasks, settled: r.settled,
    held: r.held, review: r.review, issues: r.issues, issueIds: r.issueIds ?? [],
    revenue: String(r.revenue), missing: r.missing,
    cost: r.cost == null ? null : String(r.cost),
  }));
  const data = { checkedAt: new Date(), automatic, channels };
  return db.dailyReconciliation.upsert({
    where: { day }, create: { day, ...data }, update: automatic ? {} : data,
  });
}

export async function reconcileYesterday(db, now = new Date()) {
  const policy = await db.setting.findUnique({ where: { key: reconciliationKey } });
  if (policy?.value !== true) return;
  const day = yesterday(now);
  if (await db.dailyReconciliation.findUnique({ where: { day }, select: { day: true } })) return;
  await reconcile(db, day, true);
}

export function startMonitoring(db) {
  for (const job of [monitorChannels, monitorBalances, reconcileYesterday]) {
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await job(db);
      } catch (error) {
        console.error(job.name, error.code ?? error.name);
      } finally {
        running = false;
      }
    }, 60000).unref();
  }
  setInterval(() => {
    db.channelCheck.deleteMany({ where: { checkedAt: { lt: new Date(Date.now() - 30 * 86400000) } } })
      .catch(() => console.error('清理过期渠道检测记录失败'));
  }, 86400000).unref();
}
