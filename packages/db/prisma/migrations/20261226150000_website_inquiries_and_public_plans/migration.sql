-- FIR-70 the public website (#2018, #2021, #2020).
--
-- 1. Packages & Pricing reads the active plans signed out, in platform scope.
-- 2. website_inquiries: every message a visitor sends from the website (FAQ question, contact
--    inquiry, callback request, custom-integration request). Platform data: no firm owns a row.
--    Website integration requests are kept here rather than in integration_requests, so that
--    tenant table keeps a business and a signed-in requester on every row.

-- ---------- 1. Active plans for the signed-out website ----------
-- The plan ladder is public (it is on the pricing page). Platform scope sees active plans only;
-- legacy plans and every subscription stay out of reach.
CREATE POLICY platform_plans_public_read ON platform_plans FOR SELECT
  USING (app_scope() = 'platform' AND is_active);
CREATE POLICY platform_plan_features_public_read ON platform_plan_features FOR SELECT
  USING (app_scope() = 'platform' AND EXISTS (
    SELECT 1 FROM platform_plans p WHERE p.id = plan_id AND p.is_active));

-- ---------- 2. Website inquiries ----------
-- CreateTable
CREATE TABLE "website_inquiries" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "firm_name" TEXT,
    "topic" TEXT,
    "message" TEXT,
    "product_name" TEXT,
    "website_url" TEXT,
    "account_email" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "handled_by_user_id" UUID,
    "handled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "website_inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "website_inquiries_kind_created_at_idx" ON "website_inquiries"("kind", "created_at");

-- CreateIndex
CREATE INDEX "website_inquiries_status_created_at_idx" ON "website_inquiries"("status", "created_at");

-- Values: the form limits, and the fields each kind needs.
ALTER TABLE website_inquiries ADD CONSTRAINT website_inquiries_values
  CHECK (kind IN ('FAQ_QUESTION', 'CONTACT', 'CALLBACK', 'INTEGRATION_REQUEST')
         AND status IN ('NEW', 'HANDLED')
         AND platform_text_ok(name, 120)
         AND (email IS NULL OR (char_length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
         AND (account_email IS NULL OR (char_length(account_email) <= 254 AND account_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
         AND (phone IS NULL OR (char_length(phone) <= 40 AND phone ~ '[0-9]' AND phone ~ '^[0-9+(). x-]+$'))
         AND (firm_name IS NULL OR platform_text_ok(firm_name, 160))
         AND (topic IS NULL OR platform_text_ok(topic, 80))
         AND (message IS NULL OR platform_text_ok(message, 2000))
         AND (product_name IS NULL OR platform_text_ok(product_name, 120))
         AND (website_url IS NULL OR website_url ~ '^https?://[^\s]{1,255}$'));

ALTER TABLE website_inquiries ADD CONSTRAINT website_inquiries_kind_fields
  CHECK (CASE kind
           WHEN 'FAQ_QUESTION' THEN email IS NOT NULL AND message IS NOT NULL
           WHEN 'CONTACT' THEN email IS NOT NULL AND message IS NOT NULL AND topic IS NOT NULL
           WHEN 'CALLBACK' THEN phone IS NOT NULL
           WHEN 'INTEGRATION_REQUEST' THEN email IS NOT NULL AND product_name IS NOT NULL
         END);

-- The database keeps the times and who handled it. A visitor's row arrives NEW; afterwards only
-- the status changes, and only Super Admin changes it (the policies below).
CREATE FUNCTION website_inquiries_rules() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.status := 'NEW';
    NEW.handled_by_user_id := NULL;
    NEW.handled_at := NULL;
  ELSE
    IF (to_jsonb(NEW) - 'status' - 'handled_by_user_id' - 'handled_at' - 'updated_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'handled_by_user_id' - 'handled_at' - 'updated_at') THEN
      RAISE EXCEPTION 'website inquiries: only the status changes' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.handled_by_user_id := CASE WHEN NEW.status = 'HANDLED' THEN app_current_admin_id() END;
      NEW.handled_at := CASE WHEN NEW.status = 'HANDLED' THEN now() END;
    ELSE
      NEW.handled_by_user_id := OLD.handled_by_user_id;
      NEW.handled_at := OLD.handled_at;
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER website_inquiries_rules BEFORE INSERT OR UPDATE ON website_inquiries
  FOR EACH ROW EXECUTE FUNCTION website_inquiries_rules();

-- Kept, never deleted: Super Admin marks a message handled.
GRANT SELECT, INSERT, UPDATE ON website_inquiries TO firmivra_app;

-- Platform scope (the website's public endpoint) adds a message and may read it back for the
-- insert's RETURNING; it never changes one. Super Admin (admin scope) reads all and marks them
-- handled. No firm scope reaches this table.
ALTER TABLE website_inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE website_inquiries FORCE ROW LEVEL SECURITY;
CREATE POLICY website_inquiries_platform_insert ON website_inquiries FOR INSERT
  WITH CHECK (app_scope() = 'platform');
CREATE POLICY website_inquiries_platform_read ON website_inquiries FOR SELECT
  USING (app_scope() = 'platform');
CREATE POLICY website_inquiries_admin_read ON website_inquiries FOR SELECT
  USING (app_is_admin());
CREATE POLICY website_inquiries_admin_update ON website_inquiries FOR UPDATE
  USING (app_is_admin()) WITH CHECK (app_is_admin());
