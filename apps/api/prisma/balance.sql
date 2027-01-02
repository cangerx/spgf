BEGIN;
-- CreateTable
CREATE TABLE "channel_balances" (
    "channelId" BIGINT NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "threshold" BIGINT,
    "checkedAt" TIMESTAMP(3),
    "successAt" TIMESTAMP(3),
    "error" TEXT,
    "snapshot" JSONB,

    CONSTRAINT "channel_balances_pkey" PRIMARY KEY ("channelId")
);

-- AddForeignKey
ALTER TABLE "channel_balances" ADD CONSTRAINT "channel_balances_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
