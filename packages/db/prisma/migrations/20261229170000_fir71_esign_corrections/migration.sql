-- Firm Sign FS-N12 / FS-012 (owner's Dec 20 approval on #71, item 5): a correction never edits a
-- sent request. It makes a new revision (a DRAFT copied from it, replaces_request_id), the original
-- stays as it was, and one insert-only row records what changed. Tenant-scoped with RLS on
-- app_current_business_id() and composite FKs through (business_id, id).

ALTER TABLE "esign_requests" ADD COLUMN "correction_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "esign_recipients" ADD COLUMN "re_sign_required" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "esign_requests" ADD CONSTRAINT "esign_requests_correction_version_check"
  CHECK ("correction_version" >= 0);

CREATE TABLE "esign_corrections" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "original_request_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "scope" JSONB NOT NULL,
    "before_sha256" TEXT NOT NULL,
    "after_sha256" TEXT NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "esign_corrections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "esign_corrections_values" CHECK (
      "version" >= 1
      AND "request_id" <> "original_request_id"
      AND esign_text_ok("reason", 500)
      AND jsonb_typeof("scope") = 'object'
      AND esign_hex64("before_sha256") AND esign_hex64("after_sha256"))
);

CREATE UNIQUE INDEX "esign_corrections_business_id_request_id_key" ON "esign_corrections"("business_id", "request_id");
CREATE INDEX "esign_corrections_business_id_original_request_id_idx" ON "esign_corrections"("business_id", "original_request_id");

ALTER TABLE "esign_corrections" ADD CONSTRAINT "esign_corrections_business_id_request_id_fkey"
  FOREIGN KEY ("business_id", "request_id") REFERENCES "esign_requests"("business_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "esign_corrections" ADD CONSTRAINT "esign_corrections_business_id_original_request_id_fkey"
  FOREIGN KEY ("business_id", "original_request_id") REFERENCES "esign_requests"("business_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "esign_corrections" ADD CONSTRAINT "esign_corrections_business_id_actor_user_id_fkey"
  FOREIGN KEY ("business_id", "actor_user_id") REFERENCES "memberships"("business_id", "user_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Insert-only: a correction is a record.
GRANT SELECT, INSERT ON "esign_corrections" TO firmivra_app;
ALTER TABLE "esign_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "esign_corrections" FORCE ROW LEVEL SECURITY;
CREATE POLICY "esign_corrections_business" ON "esign_corrections"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

-- The revision number and who signs again are set while the request is a DRAFT, never after.
CREATE FUNCTION esign_correction_columns() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
  AS $$
DECLARE
  req_status text;
BEGIN
  IF TG_TABLE_NAME = 'esign_requests' THEN
    IF NEW.correction_version IS DISTINCT FROM OLD.correction_version AND OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'esign requests: correction_version changes only while a DRAFT'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.re_sign_required IS DISTINCT FROM OLD.re_sign_required THEN
    SELECT r.status INTO req_status FROM esign_requests r WHERE r.id = NEW.request_id FOR SHARE;
    IF req_status IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION 'esign recipients: re_sign_required changes only while the request is a DRAFT'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER esign_requests_correction BEFORE UPDATE OF "correction_version" ON "esign_requests"
  FOR EACH ROW EXECUTE FUNCTION esign_correction_columns();
CREATE TRIGGER esign_recipients_correction BEFORE UPDATE OF "re_sign_required" ON "esign_recipients"
  FOR EACH ROW EXECUTE FUNCTION esign_correction_columns();
