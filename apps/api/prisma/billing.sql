-- Apply once to the pre-billing schema. Existing tasks and ledger entries stay unbilled.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "generation_tasks" ADD COLUMN "billingState" TEXT,
ADD COLUMN "charged" DECIMAL(18,4), ADD COLUMN "quote" JSONB,
ADD COLUMN "requestKey" TEXT, ADD COLUMN "reserved" DECIMAL(18,4), ADD COLUMN "upstreamId" TEXT;
ALTER TABLE "wallet_entries" ADD COLUMN "taskId" TEXT, ALTER COLUMN "adminId" DROP NOT NULL;
CREATE INDEX "generation_tasks_billingState_updatedAt_idx" ON "generation_tasks"("billingState", "updatedAt");
CREATE UNIQUE INDEX "generation_tasks_userId_requestKey_key" ON "generation_tasks"("userId", "requestKey");
CREATE UNIQUE INDEX "generation_tasks_channelId_upstreamId_key" ON "generation_tasks"("channelId", "upstreamId");
CREATE UNIQUE INDEX "wallet_entries_taskId_kind_key" ON "wallet_entries"("taskId", "kind");
ALTER TABLE "wallet_entries" ADD CONSTRAINT "wallet_entries_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "generation_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
COMMIT;
