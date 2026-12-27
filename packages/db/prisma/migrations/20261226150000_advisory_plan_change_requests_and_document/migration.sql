-- Business Advisory Review 3 (schema request firmivra-team#94, tab #77): three additive changes.
-- - BA-13: the client asks for changes to a sent plan in the portal. AdvisoryPlanStatus gets
--   CHANGES_REQUESTED, and advisory_plan_change_requests keeps each request: the exact version
--   the client commented on, their comment, and once, who resolved it and when.
-- - BP-05/08/12/13: advisory_plans.document keeps the paginated plan document, its branding and
--   the Executive Summary, so the layout survives leaving and reopening a draft.
-- Existing rows: unchanged (document '{}', no change requests).

-- CreateEnum
CREATE TYPE "AdvisoryPlanChangeRequestStatus" AS ENUM ('OPEN', 'RESOLVED');

-- AlterEnum
ALTER TYPE "AdvisoryPlanStatus" ADD VALUE 'CHANGES_REQUESTED';

-- AlterTable
ALTER TABLE "advisory_plans" ADD COLUMN     "document" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "advisory_plan_change_requests" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "comment" TEXT NOT NULL,
    "status" "AdvisoryPlanChangeRequestStatus" NOT NULL DEFAULT 'OPEN',
    "resolved_by_user_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advisory_plan_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "advisory_plan_change_requests_business_id_plan_id_status_idx" ON "advisory_plan_change_requests"("business_id", "plan_id", "status");

-- AddForeignKey
ALTER TABLE "advisory_plan_change_requests" ADD CONSTRAINT "advisory_plan_change_requests_business_id_plan_id_fkey" FOREIGN KEY ("business_id", "plan_id") REFERENCES "advisory_plans"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisory_plan_change_requests" ADD CONSTRAINT "advisory_plan_change_requests_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisory_plan_change_requests" ADD CONSTRAINT "advisory_plan_change_requests_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Grants and row-level security ----------
-- Change requests are never deleted; only their resolution is set, once.
GRANT SELECT, INSERT, UPDATE ON advisory_plan_change_requests TO firmivra_app;

ALTER TABLE advisory_plan_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE advisory_plan_change_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY advisory_plan_change_requests_business ON advisory_plan_change_requests
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

-- ---------- Data rules Prisma cannot express ----------
-- The plan document is an object of at most 500 KB (files are referenced by id, never embedded)
-- and, like the profile, never carries an EIN or SSN.
ALTER TABLE advisory_plans ADD CONSTRAINT advisory_plans_document
  CHECK (jsonb_typeof(document) = 'object' AND pg_column_size(document) <= 500000
         AND document::text !~ '"(ein|EIN|ssn|SSN|tax_?[iI]d)([_A-Z][A-Za-z0-9_]*)?"\s*:');

-- A request names a real version number and has a comment; it is resolved with who and when,
-- all together or not at all.
ALTER TABLE advisory_plan_change_requests ADD CONSTRAINT advisory_plan_change_requests_values
  CHECK (version_no >= 1 AND esign_text_ok(comment, 4000)
         AND (status = 'RESOLVED') = (resolved_at IS NOT NULL)
         AND (resolved_at IS NULL) = (resolved_by_user_id IS NULL));

-- Only the resolution is set, once; nothing else about a request ever changes.
CREATE FUNCTION advisory_plan_change_requests_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF OLD.status = 'RESOLVED'
     OR (to_jsonb(NEW) - 'status' - 'resolved_at' - 'resolved_by_user_id')
        IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'resolved_at' - 'resolved_by_user_id') THEN
    RAISE EXCEPTION 'PLAN_CHANGE_REQUEST_FROZEN: a change request never changes; its resolution is set once'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER advisory_plan_change_requests_rules BEFORE UPDATE ON advisory_plan_change_requests
  FOR EACH ROW EXECUTE FUNCTION advisory_plan_change_requests_rules();
