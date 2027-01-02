export const normalize = (text) => text.normalize('NFKC').trim().toLowerCase();

function promptText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(promptText).join('\n');
  if (!value || typeof value !== 'object') return '';
  return ['prompt', 'negative_prompt', 'input', 'messages', 'content', 'text', 'instructions']
    .filter((key) => value[key] != null)
    .map((key) => promptText(value[key])).join('\n');
}

export async function blockPrompt(db, req, kind) {
  const words = await db.bannedKeyword.findMany({ where: { enabled: true }, select: { word: true } });
  if (!words.length) return false;
  const text = normalize(promptText(req.body));
  const hit = words.find(({ word }) => text.includes(word));
  if (!hit) return false;
  await db.contentReview.create({ data: {
    userId: req.user.id, kind, modelKey: req.body.model, mode: 'input',
    status: 'blocked', reason: hit.word,
  } });
  return true;
}

// 在结算事务内创建唯一审核记录。机审请求只在事务提交后发出。
export async function enqueueReview(tx, task, result) {
  return tx.contentReview.create({ data: {
    taskId: task.id, userId: task.userId, modelKey: task.modelKey, kind: task.kind,
    mode: task.quote?.reviewMode ?? 'post', result,
  } });
}

export async function autoReview(db, item) {
  const url = process.env.MODERATION_URL;
  if (!url || !item.result?.length) return;
  let machine = '机审异常，转人工', status = 'pending';
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.MODERATION_TOKEN && { Authorization: 'Bearer ' + process.env.MODERATION_TOKEN }),
      },
      body: JSON.stringify({ taskId: item.taskId, kind: item.kind, items: item.result }),
    });
    if (!response.ok) throw Error();
    const result = await response.json();
    if (!['approved', 'rejected', 'pending'].includes(result.status)) throw Error();
    status = result.status;
    machine = typeof result.reason === 'string' && result.reason.trim() || '自动审核';
  } catch {
    // 无有效结论的任务保留在人工队列。
  }
  await db.contentReview.updateMany({
    where: { id: item.id, status: 'pending', reviewerId: null },
    data: { machine, status, ...(status !== 'pending' && { reviewedAt: new Date() }) },
  });
}

export function gateReview(res, review) {
  if (review?.status === 'rejected') {
    res.status(403).json({ id: review.taskId, status: 'failed', code: 'CONTENT_REJECTED', message: '内容审核未通过' });
    return true;
  }
  if (review?.mode === 'pre' && review.status !== 'approved') {
    res.status(202).json({ id: review.taskId, status: 'in_review', message: '内容正在审核' });
    return true;
  }
  return false;
}
