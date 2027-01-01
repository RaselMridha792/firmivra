-- Payroll Review 3 (F05, Dec 9): a client's email delivery may link the portal message it wrote, so
-- the firm's conversation shows that message as sent by Email with its delivery state instead of
-- "Portal - Delivered". As r1_message_thread_lead's outbound_recipients_rules, except the message
-- link rule (a client's EMAIL delivery, in this client's own thread). Nothing else changes.

CREATE OR REPLACE FUNCTION outbound_recipients_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  parent outbound_messages%ROWTYPE;
BEGIN
  SELECT * INTO parent FROM outbound_messages m WHERE m.business_id = NEW.business_id AND m.id = NEW.outbound_message_id;
  IF TG_OP = 'INSERT' THEN
    IF parent.status NOT IN ('DRAFT', 'SCHEDULED') OR NEW.channel <> parent.channel
       OR NEW.status NOT IN ('QUEUED', 'SKIPPED') OR NEW.attempts <> 0 THEN
      RAISE EXCEPTION 'outbound recipients: added while the message is a draft or scheduled, on its channel, queued or skipped'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.id <> OLD.id OR NEW.business_id <> OLD.business_id OR NEW.outbound_message_id <> OLD.outbound_message_id
       OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
       OR NEW.channel <> OLD.channel OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'outbound recipients: who and which message never change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.attempts < OLD.attempts THEN
      RAISE EXCEPTION 'outbound recipients: attempts only go up' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
         (OLD.status = 'QUEUED' AND NEW.status IN ('SENT', 'FAILED', 'SKIPPED'))
         OR (OLD.status = 'FAILED' AND NEW.status IN ('QUEUED', 'SKIPPED'))
         OR (OLD.status = 'SENT' AND NEW.status IN ('DELIVERED', 'READ'))
         OR (OLD.status = 'DELIVERED' AND NEW.status = 'READ')) THEN
      RAISE EXCEPTION 'outbound recipients: a recipient cannot go from % to % (never sent twice)', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at THEN
      RAISE EXCEPTION 'outbound recipients: the time it was sent is set once' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Bulk sends respect an opt-out (or a bounce, invalid address or complaint) on email and text, always.
  -- The consent record is R39's communication_consents.
  IF parent.kind = 'BULK' AND NEW.status IN ('QUEUED', 'SENT') AND NEW.channel IN ('EMAIL', 'SMS')
     AND EXISTS (SELECT 1 FROM communication_consents c
                 WHERE c.business_id = NEW.business_id AND c.status <> 'OPTED_IN' AND c.channel::text = NEW.channel::text
                   AND (c.client_id = NEW.client_id OR c.lead_id = NEW.lead_id)) THEN
    RAISE EXCEPTION 'outbound recipients: this contact opted out of this channel' USING ERRCODE = 'check_violation';
  END IF;
  -- A portal delivery links the conversation message it made, in this client's own thread; so does a
  -- client's email delivery (Payroll Review 3 F05: its notice points to that portal message, and the
  -- conversation labels it Email); an email or text to a lead links the copy it wrote in that lead's
  -- own thread (r1_message_thread_lead).
  IF NEW.message_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM messages m JOIN message_threads t ON t.id = m.thread_id
        WHERE m.business_id = NEW.business_id AND m.id = NEW.message_id
          AND ((NEW.channel IN ('PORTAL', 'EMAIL') AND t.client_id = NEW.client_id)
               OR (NEW.channel IN ('EMAIL', 'SMS') AND t.lead_id = NEW.lead_id))) THEN
    RAISE EXCEPTION 'outbound recipients: the message must be in this client''s own thread (portal or email), or this lead''s own thread'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
