-- Compliance Review 3 (approved for dev, Dec 27): client schedules by service (D01), reminders
-- inherited from the firm default (D04) and the record of reminders sent (Send Reminder Now).
-- Additive only: three new tables and one column with a constant default (no table rewrite). Policies
-- and grants on compliance_deadlines are table-wide and cover the new column. The backfill runs per
-- firm because RLS is forced and the migration role does not bypass it on RDS.

-- CreateEnum
CREATE TYPE "ServiceScheduleCadence" AS ENUM ('MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL');

-- CreateEnum
CREATE TYPE "ServiceScheduleSource" AS ENUM ('PORTAL', 'INTAKE', 'STAFF');

-- CreateEnum
CREATE TYPE "ComplianceReminderKind" AS ENUM ('SCHEDULED', 'MANUAL');

-- CreateEnum
CREATE TYPE "ComplianceReminderChannel" AS ENUM ('IN_APP', 'EMAIL', 'SMS');

-- CreateEnum
CREATE TYPE "ComplianceReminderStatus" AS ENUM ('SENT', 'FAILED');

-- AlterTable
ALTER TABLE "compliance_deadlines" ADD COLUMN     "reminders_inherited" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "client_service_schedules" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "cadence" "ServiceScheduleCadence" NOT NULL,
    "day_of_period" INTEGER NOT NULL,
    "source" "ServiceScheduleSource" NOT NULL,
    "intake_submission_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "client_service_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "firm_service_schedule_defaults" (
    "business_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "cadence" "ServiceScheduleCadence" NOT NULL,
    "day_of_period" INTEGER NOT NULL,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "firm_service_schedule_defaults_pkey" PRIMARY KEY ("business_id","service_id")
);

-- CreateTable
CREATE TABLE "compliance_reminder_sends" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "deadline_id" UUID NOT NULL,
    "reminder_id" UUID,
    "kind" "ComplianceReminderKind" NOT NULL,
    "fired_for" DATE,
    "recipient_user_id" UUID,
    "recipient_client_account_id" UUID,
    "channel" "ComplianceReminderChannel" NOT NULL,
    "status" "ComplianceReminderStatus" NOT NULL,
    "error_code" TEXT,
    "sent_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_reminder_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- The target of the same-firm key from compliance_reminder_sends.
CREATE UNIQUE INDEX "compliance_deadline_reminders_business_id_id_key" ON "compliance_deadline_reminders"("business_id", "id");

-- CreateIndex
CREATE INDEX "client_service_schedules_business_id_service_id_idx" ON "client_service_schedules"("business_id", "service_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_service_schedules_business_id_client_id_service_id_s_key" ON "client_service_schedules"("business_id", "client_id", "service_id", "source");

-- CreateIndex
CREATE INDEX "compliance_reminder_sends_business_id_deadline_id_created_a_idx" ON "compliance_reminder_sends"("business_id", "deadline_id", "created_at");

-- AddForeignKey
ALTER TABLE "client_service_schedules" ADD CONSTRAINT "client_service_schedules_business_id_client_id_fkey" FOREIGN KEY ("business_id", "client_id") REFERENCES "clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_service_schedules" ADD CONSTRAINT "client_service_schedules_business_id_service_id_fkey" FOREIGN KEY ("business_id", "service_id") REFERENCES "services"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_service_schedules" ADD CONSTRAINT "client_service_schedules_business_id_intake_submission_id_fkey" FOREIGN KEY ("business_id", "intake_submission_id") REFERENCES "intake_submissions"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "firm_service_schedule_defaults" ADD CONSTRAINT "firm_service_schedule_defaults_business_id_service_id_fkey" FOREIGN KEY ("business_id", "service_id") REFERENCES "services"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_reminder_sends" ADD CONSTRAINT "compliance_reminder_sends_business_id_deadline_id_fkey" FOREIGN KEY ("business_id", "deadline_id") REFERENCES "compliance_deadlines"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- Saving a deadline's reminders replaces its rows, so only reminder_id is cleared, never business_id.
ALTER TABLE "compliance_reminder_sends" ADD CONSTRAINT "compliance_reminder_sends_business_id_reminder_id_fkey" FOREIGN KEY ("business_id", "reminder_id") REFERENCES "compliance_deadline_reminders"("business_id", "id") ON DELETE SET NULL ("reminder_id") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_reminder_sends" ADD CONSTRAINT "compliance_reminder_sends_business_id_recipient_user_id_fkey" FOREIGN KEY ("business_id", "recipient_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_reminder_sends" ADD CONSTRAINT "compliance_reminder_sends_business_id_recipient_client_acc_fkey" FOREIGN KEY ("business_id", "recipient_client_account_id") REFERENCES "client_accounts"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_reminder_sends" ADD CONSTRAINT "compliance_reminder_sends_business_id_sent_by_user_id_fkey" FOREIGN KEY ("business_id", "sent_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------- Grants, RLS, policy ----------
-- A schedule is removed to fall back to the next source; a send is only ever added.
GRANT SELECT, INSERT, UPDATE, DELETE ON client_service_schedules TO firmivra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON firm_service_schedule_defaults TO firmivra_app;
GRANT SELECT, INSERT ON compliance_reminder_sends TO firmivra_app;
REVOKE UPDATE, DELETE ON compliance_reminder_sends FROM firmivra_app;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['client_service_schedules', 'firm_service_schedule_defaults',
                           'compliance_reminder_sends'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (business_id = app_current_business_id())'
                   ' WITH CHECK (business_id = app_current_business_id())', t || '_business', t);
  END LOOP;
END
$$;

-- ---------- Shape ----------
ALTER TABLE client_service_schedules ADD CONSTRAINT client_service_schedules_shape
  CHECK (day_of_period BETWEEN 1 AND 31
         -- Only a schedule an intake answer made names its submission.
         AND (intake_submission_id IS NULL OR source = 'INTAKE'));

ALTER TABLE firm_service_schedule_defaults ADD CONSTRAINT firm_service_schedule_defaults_shape
  CHECK (day_of_period BETWEEN 1 AND 31);

ALTER TABLE compliance_reminder_sends ADD CONSTRAINT compliance_reminder_sends_shape
  CHECK (num_nonnulls(recipient_user_id, recipient_client_account_id) = 1
         -- A failed try has a short safe code, and only then.
         AND (status = 'FAILED') = (error_code IS NOT NULL)
         AND (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]{0,63}$')
         -- A manual send names its sender; a scheduled one the due date it went out for.
         AND (kind = 'MANUAL') = (sent_by_user_id IS NOT NULL)
         AND (kind = 'MANUAL' OR fired_for IS NOT NULL)
         AND (kind = 'SCHEDULED' OR reminder_id IS NULL));

-- A scheduled reminder goes out once per due date and channel. Rows are never changed, so a failed
-- try stays on record and does not stop the retry.
CREATE UNIQUE INDEX compliance_reminder_sends_scheduled_once
  ON compliance_reminder_sends (business_id, reminder_id, fired_for, channel)
  WHERE kind = 'SCHEDULED' AND status = 'SENT';

-- ---------- Backfill ----------
-- D04: a deadline that already has its own reminders keeps them when the firm default changes.
DO $$
DECLARE
  firm uuid;
  firms uuid[];
BEGIN
  PERFORM set_config('app.scope', 'platform', true);
  SELECT coalesce(array_agg(id), '{}') INTO firms FROM businesses;
  FOREACH firm IN ARRAY firms LOOP
    PERFORM set_config('app.scope', 'business', true);
    PERFORM set_config('app.current_business_id', firm::text, true);
    UPDATE compliance_deadlines d SET reminders_inherited = false
     WHERE d.business_id = firm AND d.reminders_inherited
       AND EXISTS (SELECT 1 FROM compliance_deadline_reminders r
                    WHERE r.business_id = firm AND r.deadline_id = d.id);
  END LOOP;
  PERFORM set_config('app.scope', '', true);
  PERFORM set_config('app.current_business_id', '', true);
END
$$;
