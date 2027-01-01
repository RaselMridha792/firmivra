-- Payroll Review 3 (Flow-N8, Dec 12; approved by Rasel): Generate Payroll Report and Publish
-- Report to Client. A payroll report is the firm's (DRAFT) until staff publish it to the client's
-- portal (PUBLISHED), once. Firmivra may now generate a report itself from a provider-confirmed
-- run (source 'generated', with who and when). Reports stay insert-only versions: the app may
-- change only the status and its publish facts, and only from DRAFT to PUBLISHED.
-- Existing rows become DRAFT: no report was shown in the portal before, so nothing becomes
-- client-visible by this migration.

-- CreateEnum
CREATE TYPE "PayrollReportStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- AlterTable
ALTER TABLE "payroll_reports" ADD COLUMN     "generated_at" TIMESTAMPTZ(3),
ADD COLUMN     "generated_by_user_id" UUID,
ADD COLUMN     "published_at" TIMESTAMPTZ(3),
ADD COLUMN     "published_by_user_id" UUID,
ADD COLUMN     "status" "PayrollReportStatus" NOT NULL DEFAULT 'DRAFT';

-- Shape: a generated report says who generated it and when, and has its file; a published one
-- says who published it and when.
ALTER TABLE payroll_reports DROP CONSTRAINT payroll_reports_values;
ALTER TABLE payroll_reports ADD CONSTRAINT payroll_reports_values
  CHECK (period_end >= period_start AND version >= 1
         AND source IN ('provider', 'import', 'generated')
         AND (source <> 'generated'
              OR (generated_at IS NOT NULL AND generated_by_user_id IS NOT NULL AND document_id IS NOT NULL))
         AND (status <> 'PUBLISHED' OR (published_at IS NOT NULL AND published_by_user_id IS NOT NULL))
         AND (status = 'PUBLISHED' OR (published_at IS NULL AND published_by_user_id IS NULL)));

-- A new report starts as a draft.
CREATE OR REPLACE FUNCTION payroll_reports_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'PAYROLL_REPORT_STATUS: a new report starts as a draft'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.run_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM payroll_runs r WHERE r.business_id = NEW.business_id AND r.id = NEW.run_id
            AND r.payroll_client_id = NEW.payroll_client_id) THEN
      RAISE EXCEPTION 'PAYROLL_REPORT_RUN: the run belongs to another payroll client'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.document_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM documents d WHERE d.business_id = NEW.business_id AND d.id = NEW.document_id) THEN
      RAISE EXCEPTION 'PAYROLL_REPORT_DOCUMENT: the document is not this firm''s'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- The one change: a draft is published, once (never back to draft).
  IF NOT (OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED') THEN
    RAISE EXCEPTION 'PAYROLL_REPORT_STATUS: only a draft report is published, once'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER payroll_reports_rules ON payroll_reports;
CREATE TRIGGER payroll_reports_rules BEFORE INSERT OR UPDATE ON payroll_reports
  FOR EACH ROW EXECUTE FUNCTION payroll_reports_rules();

-- Only the status and its publish facts change; every other column stays insert-only.
GRANT UPDATE (status, published_at, published_by_user_id) ON payroll_reports TO firmivra_app;
