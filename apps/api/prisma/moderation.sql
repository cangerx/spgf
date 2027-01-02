BEGIN;
-- AlterTable
ALTER TABLE "models" ADD COLUMN     "reviewMode" TEXT NOT NULL DEFAULT 'post';

-- CreateTable
CREATE TABLE "banned_keywords" (
    "id" BIGSERIAL NOT NULL,
    "word" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "banned_keywords_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_reviews" (
    "id" BIGSERIAL NOT NULL,
    "taskId" TEXT,
    "userId" BIGINT NOT NULL,
    "modelKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "result" JSONB,
    "reason" TEXT,
    "machine" TEXT,
    "reviewerId" BIGINT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "banned_keywords_word_key" ON "banned_keywords"("word");

-- CreateIndex
CREATE UNIQUE INDEX "content_reviews_taskId_key" ON "content_reviews"("taskId");

-- CreateIndex
CREATE INDEX "content_reviews_status_createdAt_idx" ON "content_reviews"("status", "createdAt");

-- CreateIndex
CREATE INDEX "content_reviews_userId_createdAt_idx" ON "content_reviews"("userId", "createdAt");

COMMIT;
