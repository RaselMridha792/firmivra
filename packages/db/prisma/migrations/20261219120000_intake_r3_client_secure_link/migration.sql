-- Intake Forms Review 3, R2-19b/21 (Rasel's written approval, Dec 19, dev): every request a client
-- gets by email carries a no-login secure link to that one form, beside the portal button.
-- 1. intakes_access_token: the secure link (token hash and expiry) may now be kept on a client's
--    intake sent by email, not only on a lead's. Everything else stays: a SHA-256 hex hash and its
--    expiry together, never past the form's own expiry. A form delivered in the portal still
--    takes no link.
-- 2. documents_intake_rules: a client's file with no signed-in uploader, answering an intake, is a
--    file through that intake's secure link. It is taken only for the client's open intake (SENT,
--    IN_PROGRESS, NEEDS_CORRECTION), not past its expiry, with a live link, while the client is not
--    archived (as lead_uploads' link rule, r55_lead_link_uploads). The rest of the function is as
--    in r55_pending_intake_files. Nothing else opens: portal uploads (with their login) and
--    carried-over lead files keep their own rules.
-- Safe on dev: one CHECK replaced (every existing row passes: no client intake has a link yet) and
-- one function replaced; no data touched.

-- ---------- 1. The secure link of a lead's or a client's emailed form ----------
ALTER TABLE intakes DROP CONSTRAINT intakes_access_token;
ALTER TABLE intakes ADD CONSTRAINT intakes_access_token
  CHECK ((access_token_hash IS NULL) = (access_token_expires_at IS NULL)
     AND (access_token_hash IS NULL
          OR ((lead_id IS NOT NULL
               OR (engagement_id IS NOT NULL AND delivery_channel IS DISTINCT FROM 'PORTAL'))
              AND access_token_hash ~ '^[0-9a-f]{64}$'))
     AND (access_token_expires_at IS NULL OR expires_at IS NULL OR access_token_expires_at <= expires_at));

-- ---------- 2. A client's file through the secure link ----------
CREATE OR REPLACE FUNCTION documents_intake_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  intake_engagement uuid;
  intake_lead uuid;
  intake_open boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.direction = 'CLIENT_TO_FIRM' THEN
      -- ACTIVE; or PENDING (a client's self-service start of a portal-published form) only for a
      -- file that answers an intake of that engagement, which must be open (checked below).
      PERFORM 1 FROM engagements e
        WHERE e.id = NEW.engagement_id
          AND (e.status = 'ACTIVE'
               OR (e.status = 'PENDING' AND NEW.intake_id IS NOT NULL
                   AND NEW.lead_upload_id IS NULL))
        FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'documents: a client can upload only to an open engagement (ACTIVE), or into an open intake of a PENDING one'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF NEW.intake_id IS NOT NULL THEN
      SELECT i.engagement_id, i.lead_id, i.status IN ('SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION')
        INTO intake_engagement, intake_lead, intake_open
        FROM intakes i WHERE i.id = NEW.intake_id FOR SHARE;
      IF NEW.direction <> 'CLIENT_TO_FIRM' OR intake_engagement IS DISTINCT FROM NEW.engagement_id
         OR (NEW.lead_upload_id IS NULL AND NOT intake_open)
         OR (NEW.lead_upload_id IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM lead_uploads u
               WHERE u.id = NEW.lead_upload_id AND u.lead_id = intake_lead
                 AND u.slot = NEW.intake_slot)) THEN
        RAISE EXCEPTION 'documents: an intake upload is a client file for an open intake of its engagement'
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.lead_upload_id IS NULL AND NEW.uploaded_by_user_id IS NULL THEN
        -- R2-19b/21: the client's own file through the intake's secure link (no one signed in):
        -- the client's open intake, not past its expiry, link live, client not archived.
        PERFORM 1 FROM intakes i JOIN clients c ON c.id = NEW.client_id
          WHERE i.id = NEW.intake_id AND i.engagement_id = NEW.engagement_id
            AND i.status IN ('SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION')
            AND (i.expires_at IS NULL OR i.expires_at > now())
            AND i.access_token_expires_at > now()
            AND c.archived_at IS NULL
          FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'documents: a file through the secure link needs the client''s open intake with a live link'
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (CASE TG_OP WHEN 'DELETE'
        THEN OLD.intake_id IS NOT NULL AND NOT coalesce(OLD.retention_until < current_date, false)
        ELSE (NEW.intake_id, NEW.intake_slot) IS DISTINCT FROM (OLD.intake_id, OLD.intake_slot) END) THEN
    PERFORM 1 FROM intakes i
      WHERE i.id = OLD.intake_id AND (TG_OP = 'DELETE' OR NEW.intake_id IS NULL)
        AND i.status IN ('SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION')
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'documents: a file only leaves its intake (detached, both cleared, or deleted) while the intake is open'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;
