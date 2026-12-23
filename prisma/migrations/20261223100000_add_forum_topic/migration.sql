-- CreateEnum
CREATE TYPE "ForumTopic" AS ENUM ('AILE', 'ILISKI', 'KAYGI', 'COCUK', 'KENDIM', 'IS_OKUL');

-- AlterTable
ALTER TABLE "forum_questions" ADD COLUMN     "topic" "ForumTopic";

-- CreateIndex
CREATE INDEX "forum_questions_status_topic_createdAt_idx" ON "forum_questions"("status", "topic", "createdAt");
