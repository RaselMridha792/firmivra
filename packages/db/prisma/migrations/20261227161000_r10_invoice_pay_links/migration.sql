-- Client Portal Review 3 R10 and N1 (approved by Rasel for dev, Dec 27, 2026): a new table,
-- invoice_pay_links, the link in an invoice email that opens that one invoice without signing in.
-- - Only the token's SHA-256 (lower-case hex) is kept, never the token.
-- - A link lasts 30 days at most, by the database's clock. After it is made, only revoking it can
--   change it, once.
-- - The invoice and the members are the same firm's (composite keys), RESTRICT on delete.
-- - Nothing existing changes, so there is no backfill.

-- CreateTable
CREATE TABLE "invoice_pay_links" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_user_id" UUID,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_pay_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_pay_links_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "invoice_pay_links_expires_at_check" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + interval '720 hours'),
    CONSTRAINT "invoice_pay_links_revoked_check" CHECK ("revoked_by_user_id" IS NULL OR "revoked_at" IS NOT NULL)
);

-- CreateIndex
CREATE INDEX "invoice_pay_links_business_id_invoice_id_idx" ON "invoice_pay_links"("business_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_pay_links_business_id_token_hash_key" ON "invoice_pay_links"("business_id", "token_hash");

-- AddForeignKey
ALTER TABLE "invoice_pay_links" ADD CONSTRAINT "invoice_pay_links_business_id_invoice_id_fkey" FOREIGN KEY ("business_id", "invoice_id") REFERENCES "invoices"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_pay_links" ADD CONSTRAINT "invoice_pay_links_business_id_revoked_by_user_id_fkey" FOREIGN KEY ("business_id", "revoked_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_pay_links" ADD CONSTRAINT "invoice_pay_links_business_id_created_by_user_id_fkey" FOREIGN KEY ("business_id", "created_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Grants and RLS ----------
-- No DELETE: a link expires or is revoked, never removed.

GRANT SELECT, INSERT, UPDATE ON "invoice_pay_links" TO firmivra_app;
ALTER TABLE "invoice_pay_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_pay_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY "invoice_pay_links_business" ON "invoice_pay_links"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

-- ---------- Rules ----------

-- The database's own clock sets when a link was made and revoked, and caps it at 30 days.
CREATE FUNCTION invoice_pay_links_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    -- 720 hours, not '30 days': the same length across a daylight saving change.
    NEW.expires_at := LEAST(NEW.expires_at, NEW.created_at + interval '720 hours');
    NEW.revoked_at := NULL;
    NEW.revoked_by_user_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.business_id <> OLD.business_id OR NEW.invoice_id <> OLD.invoice_id
     OR NEW.token_hash <> OLD.token_hash OR NEW.expires_at <> OLD.expires_at
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'invoice pay links: a link never changes its invoice, token or expiry'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
     OR NEW.revoked_by_user_id IS DISTINCT FROM OLD.revoked_by_user_id) THEN
    RAISE EXCEPTION 'invoice pay links: a revoked link stays revoked'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := now();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER invoice_pay_links_rules BEFORE INSERT OR UPDATE ON "invoice_pay_links"
  FOR EACH ROW EXECUTE FUNCTION invoice_pay_links_rules();
