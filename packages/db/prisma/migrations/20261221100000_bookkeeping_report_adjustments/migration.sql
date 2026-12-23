-- Bookkeeping Review 3, Flow-N1 and Flow-N10 (approved by Rasel Dec 17 on team issue #65): a
-- report's draft layer, kept apart from its source.
--   preparer_note: the preparer's note for the reviewer. review_note stays the reviewer's own
--                  (the reason for sending it back).
--   bookkeeping_report_adjustments: balanced changes to a report's draft figures. Each one moves
--                  an amount from one of the client's categories to another (a reclass), so it
--                  is its own offset. The ledger and the period's entered figures never change:
--                  the draft is the source plus the live adjustments, and approval keeps both.
-- An adjustment is never deleted: voiding it keeps the row (who and when) and leaves it out of
-- the draft. Adjustments are added or voided only while the report is in progress (being
-- prepared, or sent back); in review, approved or delivered they are fixed.

-- AlterTable
ALTER TABLE "bookkeeping_reports" ADD COLUMN     "preparer_note" TEXT;

-- CreateTable
CREATE TABLE "bookkeeping_report_adjustments" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "engagement_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "debit_category_id" UUID NOT NULL,
    "credit_category_id" UUID NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "document_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_user_id" UUID,

    CONSTRAINT "bookkeeping_report_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bookkeeping_report_adjustments_business_id_report_id_idx" ON "bookkeeping_report_adjustments"("business_id", "report_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookkeeping_report_adjustments_business_id_id_key" ON "bookkeeping_report_adjustments"("business_id", "id");

-- AddForeignKey
ALTER TABLE "bookkeeping_report_adjustments" ADD CONSTRAINT "bookkeeping_report_adjustments_business_id_report_id_fkey" FOREIGN KEY ("business_id", "report_id") REFERENCES "bookkeeping_reports"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookkeeping_report_adjustments" ADD CONSTRAINT "bookkeeping_report_adjustments_debit_category_fkey" FOREIGN KEY ("business_id", "engagement_id", "debit_category_id") REFERENCES "bookkeeping_categories"("business_id", "engagement_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookkeeping_report_adjustments" ADD CONSTRAINT "bookkeeping_report_adjustments_credit_category_fkey" FOREIGN KEY ("business_id", "engagement_id", "credit_category_id") REFERENCES "bookkeeping_categories"("business_id", "engagement_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookkeeping_report_adjustments" ADD CONSTRAINT "bookkeeping_report_adjustments_document_fkey" FOREIGN KEY ("business_id", "engagement_id", "document_id") REFERENCES "documents"("business_id", "engagement_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Shape ----------
ALTER TABLE bookkeeping_reports ADD CONSTRAINT bookkeeping_reports_preparer_note
  CHECK (preparer_note IS NULL OR char_length(preparer_note) <= 2000);

-- A positive amount between two different categories of the client, with a reason; voided with
-- who voided it, or not at all.
ALTER TABLE bookkeeping_report_adjustments ADD CONSTRAINT bookkeeping_report_adjustments_shape
  CHECK (amount_cents > 0
         AND debit_category_id <> credit_category_id
         AND btrim(reason) <> '' AND char_length(reason) <= 1000
         AND (voided_at IS NULL) = (voided_by_user_id IS NULL));

-- ---------- Rules ----------
-- On its report's client; added or voided only while the report is in progress (FOR SHARE keeps
-- the report there until the change commits); otherwise it never changes, and a voided one
-- stays voided.
CREATE FUNCTION bookkeeping_report_adjustments_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  report_engagement uuid;
  report_status text;
BEGIN
  SELECT r.engagement_id, r.status::text INTO report_engagement, report_status
  FROM bookkeeping_reports r
  WHERE r.business_id = NEW.business_id AND r.id = NEW.report_id
  FOR SHARE;
  IF TG_OP = 'INSERT' THEN
    IF report_engagement IS DISTINCT FROM NEW.engagement_id THEN
      RAISE EXCEPTION 'bookkeeping: a report adjustment is on its report''s client'
        USING ERRCODE = 'check_violation';
    END IF;
    IF report_status IS DISTINCT FROM 'IN_PROGRESS' THEN
      RAISE EXCEPTION 'bookkeeping: a report is adjusted only while it is in progress'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'bookkeeping: a new report adjustment is not voided'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.business_id, NEW.engagement_id, NEW.report_id, NEW.debit_category_id,
      NEW.credit_category_id, NEW.amount_cents, NEW.reason, NEW.document_id,
      NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.business_id, OLD.engagement_id, OLD.report_id, OLD.debit_category_id,
      OLD.credit_category_id, OLD.amount_cents, OLD.reason, OLD.document_id,
      OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'bookkeeping: a report adjustment never changes; void it and add another'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'bookkeeping: a voided report adjustment stays voided'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.voided_at IS NULL THEN
    RAISE EXCEPTION 'bookkeeping: a report adjustment changes only by voiding it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF report_status IS DISTINCT FROM 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'bookkeeping: a report is adjusted only while it is in progress'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.voided_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER bookkeeping_report_adjustments_rules
  BEFORE INSERT OR UPDATE ON bookkeeping_report_adjustments
  FOR EACH ROW EXECUTE FUNCTION bookkeeping_report_adjustments_rules();

-- ---------- Grants, RLS, policy ----------
-- A record: never deleted (void it instead).
GRANT SELECT, INSERT, UPDATE ON bookkeeping_report_adjustments TO firmivra_app;
ALTER TABLE bookkeeping_report_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookkeeping_report_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY bookkeeping_report_adjustments_business ON bookkeeping_report_adjustments
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
