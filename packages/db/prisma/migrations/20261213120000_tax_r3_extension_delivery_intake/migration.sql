-- Tax Returns Review 3 (Dec 13): the three rows that needed the database (owner's approval of
-- Dec 13: dev first, snapshot taken before).

-- Correction-N1: an extension belongs to one jurisdiction. Each filing (federal "US" or a state)
-- keeps the day its extension was filed outside Firmivra, the agency's confirmation number and
-- the new filing deadline. The return's own due date and the payment date never move: an
-- extension to file is not an extension to pay. The return's extension columns stay the federal
-- one (the list's queues and the deadline card read them).
ALTER TABLE "tax_return_filings"
  ADD COLUMN "extension_filed_on" DATE,
  ADD COLUMN "extended_due_on" DATE,
  ADD COLUMN "extension_confirmation" TEXT;

ALTER TABLE tax_return_filings ADD CONSTRAINT tax_return_filings_extension
  CHECK ((extension_filed_on IS NULL) = (extended_due_on IS NULL)
     AND (extended_due_on IS NULL OR extended_due_on > extension_filed_on)
     AND (extension_confirmation IS NULL
          OR (extension_filed_on IS NOT NULL
              AND char_length(extension_confirmation) BETWEEN 1 AND 64
              AND extension_confirmation = btrim(extension_confirmation))));

-- The one extension recorded before was the return's, so the federal filing's.
UPDATE tax_return_filings f
   SET extension_filed_on = r.extension_filed_on,
       extended_due_on = r.extended_due_on
  FROM tax_returns r
 WHERE r.business_id = f.business_id
   AND r.id = f.tax_return_id
   AND f.jurisdiction = 'US'
   AND r.extension_filed_on IS NOT NULL;

-- F05: documents in the new-message email as protected files. Beside the portal links (Review 2),
-- the firm may choose to attach the message's PDFs, each locked with a password staff give the
-- client apart from the email (never stored). Off by default: the portal stays the default.
-- Firm default, the client's saved choice (null keeps the firm's) and the choice the message was
-- sent with. A file is attached only with its link, so the client can always use the portal.
ALTER TABLE "message_settings"
  ADD COLUMN "client_email_attaches_documents" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE message_settings ADD CONSTRAINT message_settings_attach_with_links
  CHECK (NOT client_email_attaches_documents OR client_email_includes_documents);

ALTER TABLE "client_message_preferences" ADD COLUMN "email_attaches_documents" BOOLEAN;

ALTER TABLE "messages" ADD COLUMN "email_attaches_documents" BOOLEAN;
ALTER TABLE messages ADD CONSTRAINT messages_attach_with_links
  CHECK (email_attaches_documents IS NOT TRUE OR email_includes_documents IS TRUE);

-- Missing 05: an intake is linked to the tax return it is for (the client's own return), when
-- sent from that return or at its first submission. return_received_at is set once, by the first
-- submission that reaches the linked return (the return's "intake received" step: its history and
-- the client's notice); saving a step never sets it, and a later version never sets it again.
ALTER TABLE "intakes"
  ADD COLUMN "tax_return_id" UUID,
  ADD COLUMN "return_received_at" TIMESTAMPTZ(3);

ALTER TABLE "intakes" ADD CONSTRAINT "intakes_business_id_tax_return_id_fkey"
  FOREIGN KEY ("business_id", "tax_return_id") REFERENCES "tax_returns"("business_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX intakes_tax_return ON intakes (business_id, tax_return_id)
  WHERE tax_return_id IS NOT NULL;

ALTER TABLE intakes ADD CONSTRAINT intakes_return_received
  CHECK (return_received_at IS NULL OR tax_return_id IS NOT NULL);

CREATE FUNCTION intakes_tax_return_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.tax_return_id IS NOT NULL
     AND (TG_OP = 'INSERT'
          OR NEW.tax_return_id IS DISTINCT FROM OLD.tax_return_id
          OR NEW.engagement_id IS DISTINCT FROM OLD.engagement_id) THEN
    IF NOT EXISTS (
      SELECT 1
        FROM tax_returns r
        JOIN engagements e ON e.business_id = r.business_id AND e.client_id = r.client_id
       WHERE r.business_id = NEW.business_id
         AND r.id = NEW.tax_return_id
         AND e.id = NEW.engagement_id
    ) THEN
      RAISE EXCEPTION 'intakes: an intake is linked only to a return of its own client'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.return_received_at IS NOT NULL
     AND (NEW.return_received_at IS DISTINCT FROM OLD.return_received_at
          OR NEW.tax_return_id IS DISTINCT FROM OLD.tax_return_id) THEN
    RAISE EXCEPTION 'intakes: a received intake stays with its return'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER intakes_tax_return_rules
  BEFORE INSERT OR UPDATE ON intakes
  FOR EACH ROW EXECUTE FUNCTION intakes_tax_return_rules();
