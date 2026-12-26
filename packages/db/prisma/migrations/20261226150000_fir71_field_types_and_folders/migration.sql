-- Firm Sign (owner's Dec 20 approval on #71): FS-007/FS-N07 dedicated field types and FS-R35
-- flat named folders for templates, drafts and signed files. Tenant-scoped with RLS on
-- app_current_business_id() and composite FKs through (business_id, id).

CREATE TYPE "EsignFolderKind" AS ENUM ('TEMPLATE', 'DRAFT', 'SIGNED');

ALTER TYPE "EsignFieldType" ADD VALUE 'TITLE';
ALTER TYPE "EsignFieldType" ADD VALUE 'TIMESTAMP';
ALTER TYPE "EsignFieldType" ADD VALUE 'PREPARER_IMAGE';

ALTER TABLE "esign_templates" ADD COLUMN "folder_id" UUID;
ALTER TABLE "esign_requests" ADD COLUMN "folder_id" UUID;

CREATE TABLE "esign_folders" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "EsignFolderKind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "esign_folders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "esign_folders_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
    CONSTRAINT "esign_folders_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "esign_folders_business_id_kind_name_idx" ON "esign_folders"("business_id", "kind", "name");
CREATE UNIQUE INDEX "esign_folders_business_id_id_key" ON "esign_folders"("business_id", "id");
CREATE UNIQUE INDEX "esign_folders_business_id_kind_lower_name_key" ON "esign_folders"("business_id", "kind", lower(btrim("name")));

ALTER TABLE "esign_templates" ADD CONSTRAINT "esign_templates_business_id_folder_id_fkey"
  FOREIGN KEY ("business_id", "folder_id") REFERENCES "esign_folders"("business_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "esign_requests" ADD CONSTRAINT "esign_requests_business_id_folder_id_fkey"
  FOREIGN KEY ("business_id", "folder_id") REFERENCES "esign_folders"("business_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "esign_folders" TO firmivra_app;
ALTER TABLE "esign_folders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "esign_folders" FORCE ROW LEVEL SECURITY;
CREATE POLICY "esign_folders_business" ON "esign_folders"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
