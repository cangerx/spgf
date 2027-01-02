-- 保留原有 14 位整数空间。每百万单价 4 位小数 × 会员折扣 2 位小数。
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE models ADD COLUMN IF NOT EXISTS "outputPrice" DECIMAL(10,4);
ALTER TABLE model_channels ADD COLUMN IF NOT EXISTS "outputCost" DECIMAL(10,4);
ALTER TABLE generation_tasks
  ALTER COLUMN reserved TYPE DECIMAL(26,12),
  ALTER COLUMN charged TYPE DECIMAL(26,12),
  ALTER COLUMN "estimatedCost" TYPE DECIMAL(26,12);
ALTER TABLE wallet_entries
  ALTER COLUMN amount TYPE DECIMAL(26,12),
  ALTER COLUMN "balanceAfter" TYPE DECIMAL(26,12);
COMMIT;
