-- Bookkeeping Review 3, Flow-N11, option B (approved by Rasel Dec 17 on team issue #65): detail and
-- custom reports.
--   custom_definition: a Custom report's sections and filters, as
--                      { "sections": [...], "filters": { "accountIds": [], "categoryIds": [] } }.
--                      Only a CUSTOM report has one; recalculating stores a new version. A
--                      delivered report is already frozen (bookkeeping_reports_rules).
--   bookkeeping_report_evidence: the client's documents attached to a report as evidence, with an
--                      optional note. Linked to the real document, so a document can't be deleted
--                      while it is attached. Attached, noted or removed only while the report is in
--                      progress; in review, approved or delivered the evidence is fixed.

-- AlterTable
ALTER TABLE "bookkeeping_reports" ADD COLUMN     "custom_definition" JSONB;

-- CreateTable
CREATE TABLE "bookkeeping_report_evidence" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "engagement_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "note" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bookkeeping_report_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bookkeeping_report_evidence_business_id_id_key" ON "bookkeeping_report_evidence"("business_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bookkeeping_report_evidence_business_id_report_id_document__key" ON "bookkeeping_report_evidence"("business_id", "report_id", "document_id");

-- AddForeignKey
ALTER TABLE "bookkeeping_report_evidence" ADD CONSTRAINT "bookkeeping_report_evidence_business_id_report_id_fkey" FOREIGN KEY ("business_id", "report_id") REFERENCES "bookkeeping_reports"("business_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookkeeping_report_evidence" ADD CONSTRAINT "bookkeeping_report_evidence_document_fkey" FOREIGN KEY ("business_id", "engagement_id", "document_id") REFERENCES "documents"("business_id", "engagement_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Shape ----------
-- Only a Custom report has a definition, and it is an object.
ALTER TABLE bookkeeping_reports ADD CONSTRAINT bookkeeping_reports_custom_definition
  CHECK (custom_definition IS NULL
         OR (report_type = 'CUSTOM' AND jsonb_typeof(custom_definition) = 'object'));

-- A note, when there is one, is not blank and at most 1,000 characters.
ALTER TABLE bookkeeping_report_evidence ADD CONSTRAINT bookkeeping_report_evidence_shape
  CHECK (note IS NULL OR (btrim(note) <> '' AND char_length(note) <= 1000));

-- ---------- Rules ----------
-- On its report's client; attached, noted or removed only while the report is in progress
-- (FOR SHARE keeps the report there until the change commits). Only the note changes. A report
-- removed by the owner (never by the app: no DELETE grant on reports) takes its evidence with it.
CREATE FUNCTION bookkeeping_report_evidence_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  r_business uuid;
  r_report uuid;
  report_engagement uuid;
  report_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    r_business := OLD.business_id; r_report := OLD.report_id;
  ELSE
    r_business := NEW.business_id; r_report := NEW.report_id;
  END IF;
  SELECT r.engagement_id, r.status::text INTO report_engagement, report_status
  FROM bookkeeping_reports r
  WHERE r.business_id = r_business AND r.id = r_report
  FOR SHARE;
  IF TG_OP = 'DELETE' THEN
    -- The report itself is being removed (the cascade): nothing to keep.
    IF NOT FOUND THEN
      RETURN OLD;
    END IF;
    IF report_status IS DISTINCT FROM 'IN_PROGRESS' THEN
      RAISE EXCEPTION 'bookkeeping: report evidence changes only while the report is in progress'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF report_engagement IS DISTINCT FROM NEW.engagement_id THEN
      RAISE EXCEPTION 'bookkeeping: report evidence is on its report''s client'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := now();
  ELSIF (NEW.id, NEW.business_id, NEW.engagement_id, NEW.report_id, NEW.document_id,
         NEW.created_by_user_id, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.business_id, OLD.engagement_id, OLD.report_id, OLD.document_id,
         OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'bookkeeping: only the note of report evidence changes; remove it and attach another'
      USING ERRCODE = 'check_violation';
  END IF;
  IF report_status IS DISTINCT FROM 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'bookkeeping: report evidence changes only while the report is in progress'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bookkeeping_report_evidence_rules
  BEFORE INSERT OR UPDATE OR DELETE ON bookkeeping_report_evidence
  FOR EACH ROW EXECUTE FUNCTION bookkeeping_report_evidence_rules();

-- ---------- Grants, RLS, policy ----------
-- Evidence is removed while the report is in progress (the rules above), so DELETE is granted.
GRANT SELECT, INSERT, UPDATE, DELETE ON bookkeeping_report_evidence TO firmivra_app;
ALTER TABLE bookkeeping_report_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookkeeping_report_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY bookkeeping_report_evidence_business ON bookkeeping_report_evidence
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
