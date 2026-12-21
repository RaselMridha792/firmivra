-- Appointments Review 4 R10 (approved by Rasel for dev, Dec 21): staff can turn a service's client
-- agreement off. With it off, that service's intakes submit without signing (portal, secure link
-- and Begin Online), even with the firm's Require Signature switch on. It defaults to false (signing
-- on), so nothing changes for existing services until staff turn it off.
--   1. services.agreement_off (BOOLEAN NOT NULL DEFAULT false). The app role already has UPDATE on
--      the whole table (r0_services), so no new grant is needed; RLS on services covers it.
--   2. intake_submissions_rules(): a submit with no signature is allowed when the intake's form's
--      service has agreement_off. A signature that is given is still checked in full.

-- 1. The column -----------------------------------------------------------------------------------
ALTER TABLE services ADD COLUMN agreement_off BOOLEAN NOT NULL DEFAULT false;

-- 2. The submit rule ------------------------------------------------------------------------------
-- As r55_db_batch section 8, except the signature condition (see the note inside). The trigger
-- binding from r0_intake is unchanged.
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
  RETURN NEW;
END
$$;
