-- FIR-100: three additions, approved for dev on Jan 2. New empty columns and one new empty table: no
-- existing row changes and there is no backfill. A null means "show what is shown today".

-- CreateEnum
CREATE TYPE "AppointmentTemplateMoment" AS ENUM ('BOOKING', 'CONFIRMATION', 'REMINDER', 'RESCHEDULE', 'CANCELLATION', 'NO_SHOW');

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "service_name" TEXT;

-- AlterTable
ALTER TABLE "intake_submissions" ADD COLUMN     "service_name" TEXT;

-- AlterTable
ALTER TABLE "tax_planning_resources" ADD COLUMN     "approved_at" TIMESTAMPTZ(3),
ADD COLUMN     "approved_by_user_id" UUID,
ADD COLUMN     "jurisdiction" TEXT,
ADD COLUMN     "reviewed_on" DATE,
ADD COLUMN     "source" TEXT,
ADD COLUMN     "tax_year" INTEGER;

-- CreateTable
CREATE TABLE "appointment_type_templates" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "moment" "AppointmentTemplateMoment" NOT NULL,
    "channel" "ReminderChannel" NOT NULL,
    "template_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_user_id" UUID,

    CONSTRAINT "appointment_type_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "appointment_type_templates_business_id_template_id_idx" ON "appointment_type_templates"("business_id", "template_id");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_type_templates_business_id_type_id_moment_chann_key" ON "appointment_type_templates"("business_id", "type_id", "moment", "channel");

-- AddForeignKey
ALTER TABLE "appointment_type_templates" ADD CONSTRAINT "appointment_type_templates_business_id_type_id_fkey" FOREIGN KEY ("business_id", "type_id") REFERENCES "appointment_types"("business_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_type_templates" ADD CONSTRAINT "appointment_type_templates_business_id_template_id_fkey" FOREIGN KEY ("business_id", "template_id") REFERENCES "message_templates"("business_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_type_templates" ADD CONSTRAINT "appointment_type_templates_business_id_updated_by_user_id_fkey" FOREIGN KEY ("business_id", "updated_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_planning_resources" ADD CONSTRAINT "tax_planning_resources_business_id_approved_by_user_id_fkey" FOREIGN KEY ("business_id", "approved_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- 1. The service's name as it was ----------
-- As services.name (not blank), with a limit. On a submission it is set no later than the submit:
-- intake_submissions_rules locks a submitted version, this column included.
ALTER TABLE appointments ADD CONSTRAINT appointments_service_name
  CHECK (service_name IS NULL OR (btrim(service_name) <> '' AND char_length(service_name) <= 200));
ALTER TABLE intake_submissions ADD CONSTRAINT intake_submissions_service_name
  CHECK (service_name IS NULL OR (btrim(service_name) <> '' AND char_length(service_name) <= 200));

-- ---------- 2. An appointment type's default templates (Templates Review 3 M03) ----------
-- A default is chosen, changed and cleared; the audit log keeps the history.
GRANT SELECT, INSERT, UPDATE, DELETE ON appointment_type_templates TO firmivra_app;

ALTER TABLE appointment_type_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointment_type_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY appointment_type_templates_business ON appointment_type_templates
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

-- ---------- 3. What a planning resource is about, and its review and approval ----------
-- The federal level is written one way only, "FEDERAL", never "US". The approval says who and when.
ALTER TABLE tax_planning_resources ADD CONSTRAINT tax_planning_resources_details
  CHECK ((tax_year IS NULL OR tax_year BETWEEN 2000 AND 2100)
     AND (jurisdiction IS NULL OR (jurisdiction ~ '^(FEDERAL|[A-Z]{2})$' AND jurisdiction <> 'US'))
     AND (source IS NULL OR char_length(source) <= 500)
     AND (approved_at IS NULL) = (approved_by_user_id IS NULL));
