-- Reports Review 3 rows 02, 03, 14 and 17 (approved by Rasel for dev, Dec 27, firmivra-team#86).
-- - Rows 02 and 03: a run knows which occurrence of its schedule it is for (scheduled_for, one run
--   per occurrence) and can be canceled, which is final. report_deliveries records who each run went
--   to, one row per recipient and channel, with no address and no report content.
-- - Row 17: CUSTOM schedules, every interval_count interval_units counted from starts_on.
-- - Row 14: report_definition_versions, a saved report's definition each time it was saved. The app
--   only adds versions. Every existing saved report gets version 1 from its current definition.
-- Safe on existing rows: the new columns are nullable, and the two replaced checks accept every row
-- the old ones did.

-- CreateEnum
CREATE TYPE "ReportIntervalUnit" AS ENUM ('DAY', 'WEEK', 'MONTH');

-- CreateEnum
CREATE TYPE "ReportDeliveryChannel" AS ENUM ('EMAIL', 'IN_APP');

-- CreateEnum
CREATE TYPE "ReportDeliveryStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'CANCELED');

-- AlterTable
ALTER TABLE "report_schedules" ADD COLUMN     "interval_count" INTEGER,
ADD COLUMN     "interval_unit" "ReportIntervalUnit",
ADD COLUMN     "starts_on" DATE;

-- AlterTable
ALTER TABLE "report_runs" ADD COLUMN     "canceled_at" TIMESTAMPTZ(3),
ADD COLUMN     "canceled_by_user_id" UUID,
ADD COLUMN     "scheduled_for" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "report_deliveries" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "channel" "ReportDeliveryChannel" NOT NULL,
    "status" "ReportDeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "provider_message_id" TEXT,
    "error_code" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),
    "canceled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_definition_versions" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "definition_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "restored_from_version" INTEGER,
    "saved_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_definition_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "report_deliveries_business_id_run_id_idx" ON "report_deliveries"("business_id", "run_id");

-- CreateIndex
CREATE INDEX "report_deliveries_provider_message_id_idx" ON "report_deliveries"("provider_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_deliveries_run_id_recipient_user_id_channel_key" ON "report_deliveries"("run_id", "recipient_user_id", "channel");

-- CreateIndex
CREATE INDEX "report_definition_versions_business_id_definition_id_idx" ON "report_definition_versions"("business_id", "definition_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_definition_versions_definition_id_version_key" ON "report_definition_versions"("definition_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "report_runs_business_id_id_key" ON "report_runs"("business_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "report_runs_schedule_id_scheduled_for_key" ON "report_runs"("schedule_id", "scheduled_for");

-- AddForeignKey
ALTER TABLE "report_runs" ADD CONSTRAINT "report_runs_business_id_canceled_by_user_id_fkey" FOREIGN KEY ("business_id", "canceled_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_business_id_run_id_fkey" FOREIGN KEY ("business_id", "run_id") REFERENCES "report_runs"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_business_id_recipient_user_id_fkey" FOREIGN KEY ("business_id", "recipient_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_definition_versions" ADD CONSTRAINT "report_definition_versions_business_id_definition_id_fkey" FOREIGN KEY ("business_id", "definition_id") REFERENCES "report_definitions"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_definition_versions" ADD CONSTRAINT "report_definition_versions_business_id_saved_by_user_id_fkey" FOREIGN KEY ("business_id", "saved_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Grants, RLS, policies ----------
-- A delivery's status moves on, so it is updated; a version never changes. Neither is deleted.
GRANT SELECT, INSERT, UPDATE ON report_deliveries TO firmivra_app;
GRANT SELECT, INSERT ON report_definition_versions TO firmivra_app;
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_deliveries', 'report_definition_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (business_id = app_current_business_id())'
                   ' WITH CHECK (business_id = app_current_business_id())', t || '_business', t);
  END LOOP;
END
$$;

-- ---------- Data rules Prisma cannot express ----------
-- The same check as before, plus CUSTOM: it needs its three interval fields and no day field, and
-- every other frequency has none of the three.
ALTER TABLE report_schedules DROP CONSTRAINT report_schedules_values;
ALTER TABLE report_schedules ADD CONSTRAINT report_schedules_values
  CHECK (esign_text_ok(name, 200)
         AND (num_nonnulls(definition_id, system_key) = 1)
         AND (system_key IS NULL OR system_key ~ '^[a-z][a-z0-9_]{0,59}$')
         AND timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$'
         AND date_preset ~ '^[a-z][a-z0-9_]{0,39}$'
         AND cardinality(formats) BETWEEN 1 AND 3 AND array_position(formats, NULL) IS NULL
         AND report_formats_distinct(formats::text[])
         AND (deliver_email OR deliver_in_app)
         AND consecutive_failures >= 0
         -- The day fields each frequency needs, and no others.
         AND ((frequency = 'DAILY' AND num_nonnulls(weekday, day_of_month, month_of_year) = 0)
              OR (frequency = 'WEEKLY' AND coalesce(weekday BETWEEN 0 AND 6, false)
                  AND num_nonnulls(day_of_month, month_of_year) = 0)
              OR (frequency IN ('MONTHLY', 'QUARTERLY') AND coalesce(day_of_month BETWEEN 1 AND 31, false)
                  AND num_nonnulls(weekday, month_of_year) = 0)
              OR (frequency = 'ANNUAL' AND coalesce(day_of_month BETWEEN 1 AND 31, false)
                  AND coalesce(month_of_year BETWEEN 1 AND 12, false) AND weekday IS NULL)
              OR (frequency = 'CUSTOM' AND num_nonnulls(weekday, day_of_month, month_of_year) = 0
                  AND coalesce(interval_count BETWEEN 1 AND 52, false)
                  AND num_nonnulls(interval_unit, starts_on) = 2))
         AND (frequency = 'CUSTOM' OR num_nonnulls(interval_count, interval_unit, starts_on) = 0)
         AND (deleted_at IS NULL OR active = false));

-- The same check as before, plus CANCELED (finished, with the time it was canceled and no error)
-- and the occurrence, which only a schedule's own run has.
ALTER TABLE report_runs DROP CONSTRAINT report_runs_values;
ALTER TABLE report_runs ADD CONSTRAINT report_runs_values
  CHECK (num_nonnulls(definition_id, system_key) = 1
         AND (system_key IS NULL OR system_key ~ '^[a-z][a-z0-9_]{0,59}$')
         AND (range_from IS NULL OR range_to IS NULL OR range_from <= range_to)
         AND jsonb_typeof(definition_snapshot) = 'object' AND pg_column_size(definition_snapshot) <= 50000
         AND (row_count IS NULL OR row_count >= 0)
         AND (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,59}$')
         AND (status = 'FAILED') = (error_code IS NOT NULL)
         AND (status IN ('QUEUED', 'RUNNING')) = (finished_at IS NULL)
         AND (status = 'CANCELED') = (canceled_at IS NOT NULL)
         AND (canceled_by_user_id IS NULL OR status = 'CANCELED')
         AND (kind = 'SCHEDULED') = (schedule_id IS NOT NULL)
         AND (scheduled_for IS NULL OR schedule_id IS NOT NULL)
         AND (kind = 'VIEW' OR format IS NOT NULL OR kind = 'SNAPSHOT')
         AND (s3_key IS NULL OR (starts_with(s3_key, 'tenant/' || business_id || '/reports/')
                                 AND s3_key ~ '^[A-Za-z0-9/._-]+$' AND s3_key !~ '(^|/)\.\.?(/|$)')));

-- A finished run never changes, a canceled one included.
CREATE OR REPLACE FUNCTION report_runs_frozen() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF OLD.status IN ('SUCCEEDED', 'FAILED', 'CANCELED') THEN
    RAISE EXCEPTION 'REPORT_RUN_FINISHED: a finished report run does not change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- Each status has its own time, so a screen never shows a delivery nothing proves: an email is
-- DELIVERED only with the provider's message id. A failed one keeps a code, never the message.
ALTER TABLE report_deliveries ADD CONSTRAINT report_deliveries_values
  CHECK (attempts >= 0
         AND (provider_message_id IS NULL OR char_length(btrim(provider_message_id)) BETWEEN 1 AND 300)
         AND (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,59}$')
         AND (status <> 'QUEUED' OR num_nonnulls(sent_at, delivered_at) = 0)
         AND (status <> 'SENT' OR sent_at IS NOT NULL)
         AND (status = 'DELIVERED') = (delivered_at IS NOT NULL)
         AND (status <> 'DELIVERED' OR (sent_at IS NOT NULL
              AND (channel <> 'EMAIL' OR provider_message_id IS NOT NULL)))
         AND (status <> 'FAILED' OR num_nonnulls(failed_at, error_code) = 2)
         AND (status = 'CANCELED') = (canceled_at IS NOT NULL)
         AND (status <> 'CANCELED' OR sent_at IS NULL));

-- A restore names an earlier version of the same report.
ALTER TABLE report_definition_versions ADD CONSTRAINT report_definition_versions_values
  CHECK (version >= 1 AND esign_text_ok(name, 200)
         AND (restored_from_version IS NULL OR restored_from_version BETWEEN 1 AND version - 1)
         AND jsonb_typeof(definition) = 'object' AND pg_column_size(definition) <= 50000);

-- ---------- Backfill ----------
-- Version 1 of every saved report. Row security is forced on the tables, so each firm's rows are
-- read and written in that firm's own scope.
DO $$
DECLARE
  firms uuid[];
  firm uuid;
BEGIN
  PERFORM set_config('app.scope', 'platform', true);
  SELECT coalesce(array_agg(id), '{}') INTO firms FROM businesses;
  FOREACH firm IN ARRAY firms LOOP
    PERFORM set_config('app.scope', 'business', true);
    PERFORM set_config('app.current_business_id', firm::text, true);
    INSERT INTO report_definition_versions (id, business_id, definition_id, version, name, definition)
    SELECT gen_random_uuid(), d.business_id, d.id, 1, d.name,
           jsonb_build_object(
             'category', d.category, 'dataSource', d.data_source, 'description', d.description,
             'columns', to_jsonb(d.columns), 'filters', d.filters, 'groupBy', d.group_by,
             'sortBy', d.sort_by, 'sortDescending', d.sort_descending, 'showTotals', d.show_totals,
             'showLegend', d.show_legend, 'showPercentage', d.show_percentage,
             'includeComparison', d.include_comparison, 'compareTo', d.compare_to,
             'dateRule', d.date_rule, 'datePreset', d.date_preset, 'dateFrom', d.date_from,
             'dateTo', d.date_to, 'chartType', d.chart_type, 'showDataLabels', d.show_data_labels,
             'includeTaxRevenue', d.include_tax_revenue)
      FROM report_definitions d
     WHERE d.business_id = firm;
  END LOOP;
  PERFORM set_config('app.scope', '', true);
  PERFORM set_config('app.current_business_id', '', true);
END
$$;
