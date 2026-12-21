-- Appointments Review 4 R10 (approved by Rasel for dev, Dec 21): staff can turn a service's client
-- agreement off. With it off, that service's intakes submit without signing (portal, secure link
-- and Begin Online), even with the firm's Require Signature switch on. It defaults to false (signing
-- on), so nothing changes for existing services until staff turn it off.
--   1. services.agreement_off (BOOLEAN NOT NULL DEFAULT false). The app role already has UPDATE on
--      the whole table (r0_services), so no new grant is needed; RLS on services covers it.
--   2. intake_legal_acceptances (follow-up approved by Rasel for dev, Dec 21): Begin Online and a
--      lead's link keep the lead's acceptance of the firm's Terms of Service and Privacy Policy
--      inside the signature (intake_signatures.terms_document_id and privacy_document_id). With
--      the agreement off nothing is signed, so the acceptance is kept here instead: one row per
--      document version accepted, for the version submitted, with the IP and browser. Insert-only
--      (SELECT and INSERT for the app), like legal_acceptances (portal sign-up) and the signature
--      evidence; RLS by firm.
--   3. intake_submissions_rules(): a submit with no signature is allowed when the intake's form's
--      service has agreement_off. A signature that is given is still checked in full. A lead's
--      unsigned submit for such a service needs its acceptance of the firm's current Terms and
--      Privacy from the same transaction, when the firm has published both (Begin Online's rule).

-- 1. The column -----------------------------------------------------------------------------------
ALTER TABLE services ADD COLUMN agreement_off BOOLEAN NOT NULL DEFAULT false;

-- 2. A lead's Terms and Privacy acceptance on an unsigned submit ----------------------------------
-- CreateTable
CREATE TABLE "intake_legal_acceptances" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "submission_id" UUID NOT NULL,
    "legal_document_id" UUID NOT NULL,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" INET,
    "user_agent" TEXT,

    CONSTRAINT "intake_legal_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "intake_legal_acceptances_submission_id_legal_document_id_key" ON "intake_legal_acceptances"("submission_id", "legal_document_id");

-- AddForeignKey
ALTER TABLE "intake_legal_acceptances" ADD CONSTRAINT "intake_legal_acceptances_business_id_submission_id_fkey" FOREIGN KEY ("business_id", "submission_id") REFERENCES "intake_submissions"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intake_legal_acceptances" ADD CONSTRAINT "intake_legal_acceptances_business_id_legal_document_id_fkey" FOREIGN KEY ("business_id", "legal_document_id") REFERENCES "firm_legal_documents"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Insert-only: an acceptance is a record and never changes (no UPDATE or DELETE for the app, and
-- the trigger refuses them for any role).
GRANT SELECT, INSERT ON intake_legal_acceptances TO firmivra_app;
ALTER TABLE intake_legal_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake_legal_acceptances FORCE ROW LEVEL SECURITY;
-- Begin Online and a lead's link submit signed out, in the firm's business scope.
CREATE POLICY intake_legal_acceptances_business ON intake_legal_acceptances
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

ALTER TABLE intake_legal_acceptances ADD CONSTRAINT intake_legal_acceptances_user_agent
  CHECK (user_agent IS NULL OR char_length(user_agent) <= 512);

CREATE TRIGGER intake_legal_acceptances_insert_only
  BEFORE UPDATE OR DELETE ON intake_legal_acceptances
  FOR EACH ROW EXECUTE FUNCTION app_insert_only();

-- On a draft version of a lead's intake (Begin Online or a lead's link); the database's time.
CREATE FUNCTION intake_legal_acceptances_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  sub intake_submissions%ROWTYPE;
BEGIN
  -- FOR UPDATE: the draft can't be submitted or changed by another transaction meanwhile.
  SELECT * INTO sub FROM intake_submissions s WHERE s.id = NEW.submission_id FOR UPDATE;
  IF sub.id IS NULL OR sub.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'intake legal acceptances: only a draft version can be accepted'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM intakes i WHERE i.id = sub.intake_id AND i.lead_id IS NOT NULL) THEN
    RAISE EXCEPTION 'intake legal acceptances: only a lead''s intake (a client accepts at sign-up)'
      USING ERRCODE = 'check_violation';
  END IF;
  -- The transaction's time, so the submit can tell it was accepted with it.
  NEW.accepted_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER intake_legal_acceptances_rules
  BEFORE INSERT ON intake_legal_acceptances
  FOR EACH ROW EXECUTE FUNCTION intake_legal_acceptances_rules();

-- 3. The submit rule ------------------------------------------------------------------------------
-- As r55_db_batch section 8, except the signature condition and the lead's acceptance at the end
-- (see the notes inside). The trigger binding from r0_intake is unchanged.
CREATE OR REPLACE FUNCTION intake_submissions_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  last_version int;
  open_drafts int;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'intake submissions: a new version starts as a draft; sign it, then submit'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(max(s.version), 0), count(*) FILTER (WHERE s.submitted_at IS NULL)
      INTO last_version, open_drafts
      FROM intake_submissions s WHERE s.intake_id = NEW.intake_id;
    IF open_drafts > 0 THEN
      RAISE EXCEPTION 'intake submissions: an intake has one draft at a time'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.version <> last_version + 1 THEN
      RAISE EXCEPTION 'intake submissions: the next version must be %', last_version + 1
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'intake submissions: a submitted version is locked; start the next version'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.business_id <> OLD.business_id OR NEW.intake_id <> OLD.intake_id
     OR NEW.version <> OLD.version OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'intake submissions: the intake and version cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.answers IS DISTINCT FROM OLD.answers
     AND EXISTS (SELECT 1 FROM intake_signatures g WHERE g.submission_id = OLD.id) THEN
    RAISE EXCEPTION 'intake submissions: signed answers cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.submitted_at IS NULL THEN
    RETURN NEW;
  END IF;
  NEW.submitted_at := now();
  -- R55 (Intake 1): with the firm's Require Signature switch off and no signature given, the
  -- submit needs none. A firm with the switch on (or no settings row: on) still needs it, and a
  -- signature that is given is always checked as before.
  -- Appointments Review 4 (R10): the same when the intake's form's service has its client agreement
  -- turned off (services.agreement_off), whatever the firm's switch says.
  IF ((coalesce((SELECT s.require_signature FROM intake_settings s
                 WHERE s.business_id = NEW.business_id), true)
       AND NOT EXISTS (
         SELECT 1 FROM intakes i
         JOIN intake_forms f ON f.id = i.form_id
         JOIN services sv ON sv.id = f.service_id
         WHERE i.id = NEW.intake_id AND sv.agreement_off))
      OR EXISTS (SELECT 1 FROM intake_signatures g0 WHERE g0.submission_id = NEW.id))
     AND NOT EXISTS (
       SELECT 1 FROM intake_signatures g
       WHERE g.submission_id = NEW.id
         -- Signed in this transaction (signed_at is now(), stored to the millisecond).
         AND g.signed_at = now()::timestamptz(3)
         AND g.printed_name = NEW.signer_name
         AND g.signed_at = NEW.signed_at
         AND g.ip IS NOT DISTINCT FROM NEW.signer_ip
         AND g.user_agent IS NOT DISTINCT FROM NEW.signer_user_agent
         AND EXISTS (
           SELECT 1 FROM intake_signature_agreements ga
           JOIN firm_agreement_versions v ON v.id = ga.agreement_version_id
           JOIN firm_agreements a ON a.id = v.agreement_id
           WHERE ga.signature_id = g.id AND a.scope = 'ALL_INTAKES')
         -- Every published, unarchived agreement of the form's service is signed too.
         AND NOT EXISTS (
           SELECT 1 FROM intakes i
           JOIN intake_forms f ON f.id = i.form_id
           JOIN firm_agreements a ON a.service_id = f.service_id
           WHERE i.id = NEW.intake_id AND a.scope = 'SERVICE' AND a.archived_at IS NULL
             AND EXISTS (SELECT 1 FROM firm_agreement_versions v WHERE v.agreement_id = a.id)
             AND NOT EXISTS (
               SELECT 1 FROM intake_signature_agreements ga
               JOIN firm_agreement_versions v ON v.id = ga.agreement_version_id
               WHERE ga.signature_id = g.id AND v.agreement_id = a.id))) THEN
    RAISE EXCEPTION 'intake submissions: submitting needs the signature from this transaction (with the firm-wide and the service''s agreements) matching signer_name, signed_at, IP and browser'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Appointments Review 4 (R10): a lead's submit with no signature, for a service whose client
  -- agreement is off, keeps the lead's acceptance of the firm's current Terms and Privacy when the
  -- firm has published both: an intake_legal_acceptances row for each, from this transaction.
  IF NOT EXISTS (SELECT 1 FROM intake_signatures g1 WHERE g1.submission_id = NEW.id)
     AND EXISTS (
       SELECT 1 FROM intakes i
       JOIN intake_forms f ON f.id = i.form_id
       JOIN services sv ON sv.id = f.service_id
       WHERE i.id = NEW.intake_id AND i.lead_id IS NOT NULL AND sv.agreement_off)
     AND EXISTS (SELECT 1 FROM firm_legal_documents d
                 WHERE d.business_id = NEW.business_id AND d.kind = 'TERMS')
     AND EXISTS (SELECT 1 FROM firm_legal_documents d
                 WHERE d.business_id = NEW.business_id AND d.kind = 'PRIVACY')
     AND (SELECT count(DISTINCT d.kind) FROM intake_legal_acceptances la
          JOIN firm_legal_documents d ON d.id = la.legal_document_id
          WHERE la.submission_id = NEW.id
            AND la.accepted_at = now()::timestamptz(3)
            AND d.version = (SELECT max(d2.version) FROM firm_legal_documents d2
                             WHERE d2.business_id = d.business_id AND d2.kind = d.kind)) < 2 THEN
    RAISE EXCEPTION 'intake submissions: a lead''s unsigned submit needs its acceptance of the firm''s current Terms and Privacy from this transaction'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
