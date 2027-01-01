-- Firm Sign folders (FS-R35): a closed request can be put in a folder or taken out of one. The rule
-- below was written before folders (20261226150000) and refused it, so a signed request could not go
-- in a Signed folder, and a Drafts folder that held a voided one could not be deleted. Everything
-- else about a closed request still never changes. The function is as in 20261010050000 but for
-- 'folder_id' in the closed list; no row changes.
CREATE OR REPLACE FUNCTION esign_requests_rules() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
  AS $$
DECLARE
  open_statuses CONSTANT text[] := ARRAY['SENT', 'DELIVERED', 'VIEWED', 'PARTIALLY_SIGNED'];
  changed text[];
  col text;
  allowed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'esign requests: a request starts as a DRAFT' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  changed := esign_changed(to_jsonb(NEW), to_jsonb(OLD));
  IF changed && ARRAY['id', 'business_id', 'source', 'sender_user_id', 'created_at',
                      'replaces_request_id', 'template_id', 'template_version'] THEN
    RAISE EXCEPTION 'esign requests: the sender, source and template never change'
      USING ERRCODE = 'check_violation';
  END IF;
  FOREACH col IN ARRAY changed LOOP
    IF col = ANY (ARRAY['completed_at', 'final_sha256', 'certificate_sha256', 'final_document_id',
                        'certificate_document_id', 'expired_at', 'voided_at', 'void_reason',
                        'voided_by_user_id', 'replaced_by_request_id', 'expiry_warned_at'])
       AND to_jsonb(OLD) ->> col IS NOT NULL THEN
      RAISE EXCEPTION 'esign requests: % is set once', col USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  IF OLD.status NOT IN ('DRAFT', 'NEEDS_APPROVAL')
     AND changed && ARRAY['client_id', 'engagement_id', 'routing', 'page_plan', 'sent_at',
       'expires_at', 'original_sha256', 'expiry_days', 'reminder_first_after_days',
       'reminder_every_days', 'reminder_max', 'expiry_warning_days'] THEN
    RAISE EXCEPTION 'esign requests: what was sent cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('COMPLETED', 'DECLINED', 'EXPIRED', 'VOIDED')
     AND NOT changed <@ ARRAY['final_document_id', 'certificate_document_id',
                              'replaced_by_request_id', 'last_activity_at', 'folder_id'] THEN
    RAISE EXCEPTION 'esign requests: a % request cannot change', OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status <> OLD.status THEN
    allowed := CASE
      WHEN OLD.status = 'DRAFT' THEN NEW.status IN ('NEEDS_APPROVAL', 'SENT')
      WHEN OLD.status = 'NEEDS_APPROVAL' THEN NEW.status IN ('DRAFT', 'SENT', 'VOIDED')
      WHEN OLD.status::text = ANY (open_statuses) THEN
        NEW.status::text = ANY (open_statuses) OR NEW.status IN ('DECLINED', 'EXPIRED', 'VOIDED')
        OR (NEW.status = 'COMPLETED' AND OLD.status = 'PARTIALLY_SIGNED')
      ELSE false END;
    IF NOT allowed THEN
      RAISE EXCEPTION 'esign requests: % cannot become %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW.final_document_id IS DISTINCT FROM OLD.final_document_id
      AND NOT EXISTS (SELECT 1 FROM documents d
                      WHERE d.id = NEW.final_document_id AND d.esign_request_id = NEW.id
                        AND d.sha256 = NEW.final_sha256 AND d.s3_key LIKE '%/final/%'))
     OR (NEW.certificate_document_id IS DISTINCT FROM OLD.certificate_document_id
      AND NOT EXISTS (SELECT 1 FROM documents d
                      WHERE d.id = NEW.certificate_document_id AND d.esign_request_id = NEW.id
                        AND d.sha256 = NEW.certificate_sha256 AND d.s3_key LIKE '%/certificate/%')) THEN
    RAISE EXCEPTION 'esign requests: the filed documents must be its own final PDF and certificate'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.replaced_by_request_id IS DISTINCT FROM OLD.replaced_by_request_id
     AND NOT EXISTS (SELECT 1 FROM esign_requests r
                     WHERE r.id = NEW.replaced_by_request_id AND r.replaces_request_id = NEW.id) THEN
    RAISE EXCEPTION 'esign requests: the replacement must name this request'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
