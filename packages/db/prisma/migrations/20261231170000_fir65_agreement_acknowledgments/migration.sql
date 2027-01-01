-- Bookkeeping Review 3 Flow-N6 (the lead's Dec 31 approval on #84, dev only): a client login
-- acknowledges one exact agreement version in the portal, opened from an announcement that links
-- that version. The client reviews the text (and the PDF, if any), ticks the required
-- acknowledgments and types their name. Saved once per login and version; never changed or
-- deleted.

-- AlterTable
ALTER TABLE "communications" ADD COLUMN     "agreement_version_id" UUID;

-- CreateTable
CREATE TABLE "agreement_acknowledgments" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "agreement_version_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "client_account_id" UUID NOT NULL,
    "communication_id" UUID,
    "printed_name" TEXT NOT NULL,
    "acknowledgments" JSONB NOT NULL DEFAULT '[]',
    "body_sha256" TEXT NOT NULL,
    "pdf_sha256" TEXT,
    "acknowledged_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" INET,
    "user_agent" TEXT,

    CONSTRAINT "agreement_acknowledgments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agreement_acknowledgments_business_id_client_id_idx" ON "agreement_acknowledgments"("business_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "agreement_acknowledgments_business_id_agreement_version_id__key" ON "agreement_acknowledgments"("business_id", "agreement_version_id", "client_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "agreement_acknowledgments_business_id_id_key" ON "agreement_acknowledgments"("business_id", "id");

-- AddForeignKey
ALTER TABLE "agreement_acknowledgments" ADD CONSTRAINT "agreement_acknowledgments_business_id_agreement_version_id_fkey" FOREIGN KEY ("business_id", "agreement_version_id") REFERENCES "firm_agreement_versions"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreement_acknowledgments" ADD CONSTRAINT "agreement_acknowledgments_business_id_client_id_fkey" FOREIGN KEY ("business_id", "client_id") REFERENCES "clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreement_acknowledgments" ADD CONSTRAINT "agreement_acknowledgments_business_id_client_account_id_fkey" FOREIGN KEY ("business_id", "client_account_id") REFERENCES "client_accounts"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreement_acknowledgments" ADD CONSTRAINT "agreement_acknowledgments_business_id_communication_id_fkey" FOREIGN KEY ("business_id", "communication_id") REFERENCES "communications"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communications" ADD CONSTRAINT "communications_business_id_agreement_version_id_fkey" FOREIGN KEY ("business_id", "agreement_version_id") REFERENCES "firm_agreement_versions"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Grants: acknowledgments are insert-only ----------
GRANT SELECT, INSERT ON agreement_acknowledgments TO firmivra_app;

-- ---------- RLS: only the current business ----------
ALTER TABLE agreement_acknowledgments ENABLE ROW LEVEL SECURITY;
ALTER TABLE agreement_acknowledgments FORCE ROW LEVEL SECURITY;
CREATE POLICY agreement_acknowledgments_business ON agreement_acknowledgments
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

-- ---------- Data rules Prisma cannot express ----------
ALTER TABLE agreement_acknowledgments ADD CONSTRAINT agreement_acknowledgments_printed_name
  CHECK (btrim(printed_name) <> '' AND char_length(printed_name) <= 200
         AND app_no_hidden_characters(printed_name));
ALTER TABLE agreement_acknowledgments ADD CONSTRAINT agreement_acknowledgments_hashes
  CHECK (body_sha256 ~ '^[0-9a-f]{64}$' AND (pdf_sha256 IS NULL OR pdf_sha256 ~ '^[0-9a-f]{64}$'));
ALTER TABLE agreement_acknowledgments ADD CONSTRAINT agreement_acknowledgments_array
  CHECK (jsonb_typeof(acknowledgments) = 'array');
ALTER TABLE agreement_acknowledgments ADD CONSTRAINT agreement_acknowledgments_user_agent
  CHECK (user_agent IS NULL OR char_length(user_agent) <= 512);

-- ---------- Insert-only: no UPDATE or DELETE for any role ----------
CREATE TRIGGER agreement_acknowledgments_insert_only
  BEFORE UPDATE OR DELETE ON agreement_acknowledgments
  FOR EACH ROW EXECUTE FUNCTION app_insert_only();

-- ---------- On insert ----------
-- The time is the database's. The version's agreement is not archived; the hashes are the
-- version's; the login belongs to the client; and every required acknowledgment of the version
-- was shown with its exact words and ticked.
CREATE FUNCTION agreement_acknowledgments_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  ver firm_agreement_versions%ROWTYPE;
  series firm_agreements%ROWTYPE;
BEGIN
  NEW.acknowledged_at := now();

  SELECT * INTO ver FROM firm_agreement_versions
  WHERE business_id = NEW.business_id AND id = NEW.agreement_version_id;
  SELECT * INTO series FROM firm_agreements
  WHERE business_id = ver.business_id AND id = ver.agreement_id;
  IF series.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'agreement acknowledgments: the agreement is archived'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.body_sha256 <> ver.body_sha256 OR NEW.pdf_sha256 IS DISTINCT FROM ver.pdf_sha256 THEN
    RAISE EXCEPTION 'agreement acknowledgments: the hashes must be the version''s'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM client_accounts a
       WHERE a.business_id = NEW.business_id AND a.id = NEW.client_account_id
         AND a.client_id = NEW.client_id) THEN
    RAISE EXCEPTION 'agreement acknowledgments: the login must belong to the client'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Not a list: agreement_acknowledgments_array refuses it.
  IF jsonb_typeof(NEW.acknowledgments) <> 'array' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
       SELECT 1 FROM jsonb_array_elements(ver.acknowledgments) r
       WHERE r -> 'required' = 'true'::jsonb
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(NEW.acknowledgments) a
           WHERE a ->> 'key' = r ->> 'key'
             AND a ->> 'label' = r ->> 'label'
             AND a ->> 'text' = r ->> 'text'
             AND a -> 'checked' = 'true'::jsonb)) THEN
    RAISE EXCEPTION 'agreement acknowledgments: every required acknowledgment must be ticked'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER agreement_acknowledgments_rules
  BEFORE INSERT ON agreement_acknowledgments
  FOR EACH ROW EXECUTE FUNCTION agreement_acknowledgments_rules();
