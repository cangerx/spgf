BEGIN;
-- CreateTable
CREATE TABLE "channel_checks" (
    "id" BIGSERIAL NOT NULL,
    "channelId" BIGINT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "automatic" BOOLEAN NOT NULL,

    CONSTRAINT "channel_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_reconciliations" (
    "day" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "automatic" BOOLEAN NOT NULL,
    "channels" JSONB NOT NULL,

    CONSTRAINT "daily_reconciliations_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE INDEX "channel_checks_channelId_checkedAt_idx" ON "channel_checks"("channelId", "checkedAt");

-- CreateIndex
CREATE INDEX "channel_checks_checkedAt_idx" ON "channel_checks"("checkedAt");

COMMIT;
