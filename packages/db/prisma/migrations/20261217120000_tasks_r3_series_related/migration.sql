-- Tasks Review 3 R03 (Rasel's approval of Dec 16, firmivra-team#73; dev first, snapshot before).
-- Convert to Recurring carries the task's tax plan and its custom Related To note into the series,
-- and every task the series makes starts with them. A tax return or a deadline is one period's,
-- so it stays on the first task only and has no column here. Both columns are nullable and no
-- row is backfilled: a series made before keeps both NULL, as today. The table keeps its policies
-- and grants (they cover every column).

-- AlterTable
ALTER TABLE "task_series" ADD COLUMN     "related_text" TEXT,
ADD COLUMN     "tax_plan_id" UUID;

-- CreateIndex
CREATE INDEX "task_series_business_id_tax_plan_id_idx" ON "task_series"("business_id", "tax_plan_id");

-- AddForeignKey
ALTER TABLE "task_series" ADD CONSTRAINT "task_series_business_id_client_id_tax_plan_id_fkey" FOREIGN KEY ("business_id", "client_id", "tax_plan_id") REFERENCES "tax_plans"("business_id", "client_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Data rules Prisma cannot express ----------
-- The same rule as tasks.related_text: 1 to 200 characters, and an engagement or this text, never
-- both.
ALTER TABLE task_series ADD CONSTRAINT task_series_related_text
  CHECK ((related_text IS NULL OR char_length(btrim(related_text)) BETWEEN 1 AND 200)
     AND NOT (engagement_id IS NOT NULL AND related_text IS NOT NULL));
