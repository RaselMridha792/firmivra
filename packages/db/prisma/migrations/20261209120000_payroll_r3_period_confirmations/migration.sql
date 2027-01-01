-- Payroll Review 3 (Flow-N3, Dec 9): the client's confirmation of a pay period. The firm asks; the
-- client's main portal login answers No Changes or Submit Changes (with what changed). Awaiting
-- Response until then: silence never counts as approval. Who answered and when are kept. No
-- timesheet approval and no payroll submission happen here. One per run.

CREATE TYPE "PayrollConfirmationStatus" AS ENUM ('AWAITING', 'NO_CHANGES', 'CHANGES_SUBMITTED');

CREATE TABLE "payroll_period_confirmations" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "payroll_client_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "status" "PayrollConfirmationStatus" NOT NULL DEFAULT 'AWAITING',
    "changes_note" TEXT,
    "requested_by_user_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responded_by_client_account_id" UUID,
    "responded_by_name" TEXT,
    "responded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_period_confirmations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payroll_period_confirmations_business_id_run_id_key" ON "payroll_period_confirmations"("business_id", "run_id");
CREATE UNIQUE INDEX "payroll_period_confirmations_business_id_id_key" ON "payroll_period_confirmations"("business_id", "id");
CREATE INDEX "payroll_period_confirmations_business_id_payroll_client_id_status_idx" ON "payroll_period_confirmations"("business_id", "payroll_client_id", "status");

ALTER TABLE "payroll_period_confirmations" ADD CONSTRAINT "payroll_period_confirmations_business_id_payroll_client_id_fkey" FOREIGN KEY ("business_id", "payroll_client_id") REFERENCES "payroll_clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_period_confirmations" ADD CONSTRAINT "payroll_period_confirmations_business_id_run_id_fkey" FOREIGN KEY ("business_id", "run_id") REFERENCES "payroll_runs"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An answer has its responder and time; Awaiting has neither. Submitted changes say what changed.
ALTER TABLE payroll_period_confirmations ADD CONSTRAINT payroll_period_confirmations_answer
  CHECK ((status = 'AWAITING') = (responded_at IS NULL)
         AND (responded_at IS NULL) = (responded_by_name IS NULL)
         AND (status <> 'CHANGES_SUBMITTED'
              OR (changes_note IS NOT NULL AND char_length(btrim(changes_note)) BETWEEN 1 AND 2000))
         AND (changes_note IS NULL OR char_length(changes_note) <= 2000)
         AND (responded_by_name IS NULL OR char_length(btrim(responded_by_name)) BETWEEN 1 AND 200));

-- Answered once: an answer is never changed or taken back (the firm asks again on the next run).
CREATE FUNCTION payroll_period_confirmations_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.business_id <> OLD.business_id OR NEW.run_id <> OLD.run_id
     OR NEW.payroll_client_id <> OLD.payroll_client_id OR NEW.requested_at <> OLD.requested_at
     OR NEW.requested_by_user_id <> OLD.requested_by_user_id THEN
    RAISE EXCEPTION 'payroll period confirmations: the run and the request do not change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'AWAITING' THEN
    RAISE EXCEPTION 'payroll period confirmations: an answer is final'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payroll_period_confirmations_rules BEFORE UPDATE ON payroll_period_confirmations
  FOR EACH ROW EXECUTE FUNCTION payroll_period_confirmations_rules();

GRANT SELECT, INSERT, UPDATE ON payroll_period_confirmations TO firmivra_app;
ALTER TABLE payroll_period_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_period_confirmations FORCE ROW LEVEL SECURITY;
CREATE POLICY payroll_period_confirmations_tenant ON payroll_period_confirmations
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
