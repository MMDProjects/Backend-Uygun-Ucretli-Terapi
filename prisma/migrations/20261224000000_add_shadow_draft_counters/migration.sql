-- AlterTable
ALTER TABLE "system_settings" ADD COLUMN     "shadowDraftCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "shadowDraftCount" INTEGER NOT NULL DEFAULT 0;
