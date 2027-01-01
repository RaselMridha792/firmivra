-- Clients Review 3 R01 (the lead's Dec 28 approval on #84): when the provider's event says an
-- email was delivered or bounced. Both stay empty until such an event arrives; the bounce kind is
-- a short code in last_error (BOUNCE_PERMANENT, BOUNCE_TRANSIENT, SUPPRESSED), never the address
-- or the provider's text.

ALTER TABLE "notification_deliveries" ADD COLUMN "delivered_at" TIMESTAMPTZ(3),
ADD COLUMN "bounced_at" TIMESTAMPTZ(3);

-- A delivered or bounced email was sent: it keeps its sent_at.
ALTER TABLE notification_deliveries DROP CONSTRAINT notification_deliveries_sent_at;
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_sent_at
  CHECK ((status IN ('SENT', 'DELIVERED', 'BOUNCED')) = (sent_at IS NOT NULL));
-- Only an email is delivered or bounced; DELIVERED has its time, and keeps it when it bounces.
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_events_email_only
  CHECK (status NOT IN ('DELIVERED', 'BOUNCED') OR channel = 'EMAIL');
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_delivered_at
  CHECK ((status <> 'DELIVERED' OR delivered_at IS NOT NULL)
    AND (delivered_at IS NULL OR status IN ('DELIVERED', 'BOUNCED')));
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_bounced_at
  CHECK ((status = 'BOUNCED') = (bounced_at IS NOT NULL));

-- As before, with the two new steps: SENT -> DELIVERED, and SENT or DELIVERED -> BOUNCED (a
-- bounce can arrive after the delivery). SKIPPED and BOUNCED are final; the event times, once
-- set, never change.
CREATE OR REPLACE FUNCTION notification_deliveries_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('QUEUED', 'SKIPPED') OR NEW.attempts <> 0 THEN
      RAISE EXCEPTION 'notification deliveries: a delivery starts QUEUED or SKIPPED, with no attempts'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id <> OLD.id OR NEW.business_id <> OLD.business_id
     OR NEW.notification_id <> OLD.notification_id OR NEW.channel <> OLD.channel
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'notification deliveries: the notification and channel cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status IN ('QUEUED', 'FAILED') AND NEW.status IN ('QUEUED', 'SENT', 'FAILED', 'SKIPPED'))
       OR (OLD.status = 'SENT' AND NEW.status IN ('DELIVERED', 'BOUNCED'))
       OR (OLD.status = 'DELIVERED' AND NEW.status = 'BOUNCED')) THEN
    RAISE EXCEPTION 'notification deliveries: a sent or skipped delivery is final (a sent email only becomes DELIVERED or BOUNCED)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.delivered_at IS NOT NULL AND NEW.delivered_at IS DISTINCT FROM OLD.delivered_at)
     OR (OLD.bounced_at IS NOT NULL AND NEW.bounced_at IS DISTINCT FROM OLD.bounced_at) THEN
    RAISE EXCEPTION 'notification deliveries: a delivery or bounce time never changes'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.attempts < OLD.attempts THEN
    RAISE EXCEPTION 'notification deliveries: attempts only go up'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
