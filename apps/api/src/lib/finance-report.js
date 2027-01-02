import { Prisma } from '@prisma/client';
const day = 86400000;
function date(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(s)) return NaN;
  const value = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(value) && new Date(value).toISOString().startsWith(s)
    ? value - 8 * 3600000
    : NaN;
}
export async function financeReport(db, query, snapshot = false) {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const {
    group = 'day',
    start,
    end = today,
    current = '1',
    pageSize = '20',
  } = query;
  const stop = date(end) + day,
    begin = start === undefined ? stop - 30 * day : date(start);
  if (
    !(stop > begin && stop - begin <= 366 * day) ||
    !['day', 'model', 'channel', 'user', 'issues'].includes(group) ||
    ![current, pageSize].every(
      (v) => typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v)
    ) ||
    +pageSize > 100
  )
    throw Object.assign(Error('查询日期或分页无效，最多 366 天'), {
      status: 400,
    });
  // Prisma DateTime 为 UTC timestamp，显式比较同类型，避免数据库会话时区再次平移日界。
  const from = Prisma.sql`${new Date(begin).toISOString()}::timestamp`,
    until = Prisma.sql`${new Date(stop).toISOString()}::timestamp`;
  const bucket = {
    day: Prisma.sql`to_char(at_time + interval '8 hours','YYYY-MM-DD')`,
    model: Prisma.sql`"modelKey"`,
    channel: Prisma.sql`coalesce("channelId"::text,'未知')`,
    user: Prisma.sql`coalesce(t."userId"::text,'未知')`,
    issues: Prisma.sql`t.id`,
  }[group];
  const credits = ['day', 'user'].includes(group)
    ? Prisma.sql`UNION ALL SELECT ${
        group === 'day'
          ? Prisma.sql`to_char("createdAt" + interval '8 hours','YYYY-MM-DD')`
          : Prisma.sql`"userId"::text`
      }, null::text,null::numeric,null::numeric,false,amount,null::text,null::text,null::text FROM wallet_entries WHERE kind IN ('manual','reverse','epay','epay_bonus') AND "createdAt">=${from} AND "createdAt"<${until}`
    : Prisma.empty;
  const extra = snapshot ? Prisma.sql`
    count(*)::int tasks,
    count(*) FILTER(WHERE state='review')::int review,
    count(*) FILTER(WHERE state='held')::int held,
    (array_agg(task_id ORDER BY task_id) FILTER(WHERE mismatch))[1:50] AS "issueIds",` : Prisma.empty;
  const pagination = snapshot ? Prisma.empty :
    Prisma.sql`LIMIT ${+pageSize} OFFSET ${(+current - 1) * +pageSize}`;
  const result = await db.$queryRaw`
 WITH tasks AS (
 SELECT t.*,coalesce(t."settledAt",t."updatedAt") at_time FROM generation_tasks t
 WHERE "billingState" IS NOT NULL AND coalesce(t."settledAt",t."updatedAt")>=${from} AND coalesce(t."settledAt",t."updatedAt")<${until}
 ), events AS (
 SELECT ${bucket} bucket,"billingState" state,charged,"estimatedCost" cost,
 (t.reserved IS NULL OR coalesce(f.n,0)>1 OR h.id IS NULL OR h.amount<>-t.reserved OR h."userId"<>t."userId" OR
 CASE WHEN "billingState" IN ('settled','released') THEN f.id IS NULL OR f.kind<>CASE WHEN "billingState"='settled' THEN 'settle' ELSE 'release' END OR f."userId"<>t."userId" OR charged IS NULL OR f.amount<>t.reserved-charged OR ("billingState"='released' AND charged<>0) ELSE f.id IS NOT NULL END) mismatch,
 0::numeric credit,t."modelKey" model,t.quote->>'channelName' channel,t.id task_id
 FROM tasks t LEFT JOIN wallet_entries h ON h."taskId"=t.id AND h.kind='hold'
 LEFT JOIN LATERAL (SELECT w.*,count(*) OVER() n FROM wallet_entries w WHERE w."taskId"=t.id AND w.kind IN ('settle','release') LIMIT 1) f ON true
 ${credits}
 ), grouped AS (
 SELECT bucket, ${extra} max(channel) channel,max(model) model, sum(credit) credit,
 count(*) FILTER(WHERE state='settled')::int settled,
 count(*) FILTER(WHERE state='settled' AND cost IS NULL)::int missing,
 count(*) FILTER(WHERE mismatch)::int issues,
 coalesce(sum(charged) FILTER(WHERE state='settled'),0) revenue,
 sum(cost) FILTER(WHERE state='settled') cost,
 sum(charged-cost) FILTER(WHERE state='settled') gross
 FROM events WHERE bucket IS NOT NULL AND (${group}::text<>'issues' OR mismatch) GROUP BY bucket
 ) SELECT *,count(*) OVER()::int total FROM grouped ORDER BY ${
   group === 'day' ? Prisma.sql`bucket DESC` : Prisma.sql`revenue DESC,bucket`
 } ${pagination}`;
  return { rows: result, total: result[0]?.total ?? 0 };
}
