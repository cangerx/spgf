import { Prisma } from '@prisma/client';
import { beijingDayStart } from './risk.js';

const day = 86400000;
const dateKey = (time) => new Date(time + 8 * 3600000).toISOString().slice(0, 10);

export async function operationsOverview(db, days, now = new Date()) {
  const start = beijingDayStart(now).getTime() - (days - 1) * day;
  const previousStart = start - days * day;
  const where = { createdAt: { gte: new Date(start), lte: now } };
  // Prisma stores UTC timestamps. Group by Beijing calendar date, including today.
  const date = Prisma.sql`to_char("createdAt" + interval '8 hours', 'YYYY-MM-DD')`;
  const range = Prisma.sql`"createdAt" BETWEEN ${new Date(previousStart).toISOString()}::timestamp
    AND ${now.toISOString()}::timestamp`;
  const [users, signups, activity, popular, kinds] = await db.$transaction([
    db.user.count({ where: { createdAt: { lte: now } } }),
    db.$queryRaw`SELECT ${date} AS date, count(*)::int AS joined
      FROM users WHERE ${range} GROUP BY 1`,
    db.$queryRaw`SELECT ${date} AS date, count(*)::int AS tasks,
      count(*) FILTER (WHERE status IN ('completed','succeeded','success'))::int AS success,
      count(*) FILTER (WHERE status IN ('failed','error','canceled','cancelled'))::int AS failed
      FROM generation_tasks WHERE ${range} GROUP BY 1`,
    db.generationTask.groupBy({
      by: ['modelKey'], where, _count: { id: true },
      orderBy: [{ _count: { id: 'desc' } }, { modelKey: 'asc' }], take: 10,
    }),
    db.generationTask.groupBy({ by: ['kind'], where, _count: true }),
  ], { isolationLevel: 'RepeatableRead' });

  const daily = new Map();
  for (let i = 0; i < days * 2; i++) {
    const date = dateKey(previousStart + i * day);
    daily.set(date, { date, tasks: 0, success: 0, failed: 0, joined: 0 });
  }
  for (const row of [...signups, ...activity]) Object.assign(daily.get(row.date), row);
  const rows = [...daily.values()];
  const trend = rows.slice(days);
  const totals = (series) => {
    const result = { tasks: 0, success: 0, failed: 0, joined: 0 };
    for (const row of series)
      for (const key of Object.keys(result)) result[key] += row[key];
    return result;
  };
  return {
    users, ...totals(trend), trend, previous: totals(rows.slice(0, days)),
    updatedAt: now,
    popular: popular.map((r) => ({ model: r.modelKey, total: r._count.id })),
    kinds: kinds.map((r) => ({ kind: r.kind, total: r._count })),
  };
}
