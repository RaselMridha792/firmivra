-- R13: optional cap on real promotion redemptions; NULL remains unlimited.
ALTER TABLE promotions
  ADD COLUMN usage_limit INTEGER,
  ADD CONSTRAINT promotions_usage_limit
    CHECK (usage_limit IS NULL OR usage_limit > 0);

-- Serialize real redemptions per promotion. The next query runs after the row lock is acquired,
-- so READ COMMITTED sees the previous committed redemption before deciding whether another fits.
CREATE OR REPLACE FUNCTION promotion_redemptions_rules() RETURNS trigger
  LANGUAGE plpgsql VOLATILE
  AS $$
DECLARE
  promo promotions%ROWTYPE;
  used_count BIGINT;
BEGIN
  SELECT * INTO promo
    FROM promotions p
   WHERE p.business_id = NEW.business_id AND p.id = NEW.promotion_id
   FOR UPDATE;
  IF promo.status <> 'ACTIVE' OR (promo.starts_at IS NOT NULL AND promo.starts_at > now())
     OR (promo.ends_at IS NOT NULL AND promo.ends_at <= now()) THEN
    RAISE EXCEPTION 'promotions: only a live promotion can be used' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM invoices i
                 WHERE i.business_id = NEW.business_id AND i.id = NEW.invoice_id AND i.client_id = NEW.client_id) THEN
    RAISE EXCEPTION 'promotions: the invoice must be this client''s' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM promotion_redemptions r JOIN promotions q ON q.id = r.promotion_id
             WHERE r.business_id = NEW.business_id AND r.invoice_id = NEW.invoice_id
               AND r.promotion_id <> NEW.promotion_id
               AND NOT (promo.allow_stacking AND q.allow_stacking)) THEN
    RAISE EXCEPTION 'promotions: these promotions do not stack on one invoice' USING ERRCODE = 'check_violation';
  END IF;
  IF promo.usage_limit IS NOT NULL THEN
    SELECT count(*) INTO used_count FROM promotion_redemptions r
     WHERE r.business_id = NEW.business_id AND r.promotion_id = NEW.promotion_id;
    IF used_count >= promo.usage_limit THEN
      RAISE EXCEPTION 'promotions: usage limit reached'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'promotion_usage_limit_reached';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
