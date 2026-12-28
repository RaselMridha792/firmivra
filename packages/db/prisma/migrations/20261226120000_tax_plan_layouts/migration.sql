-- Tax Planning Review 3 R02 (approved by Rasel for dev, Dec 26, firmivra-team#76): a new table,
-- tax_plan_layouts, the plan's document as staff laid it out in the app (changed text, text boxes
-- placed on a page, pictures, the logo place and the margins). One layout per plan, the same for
-- every staff member.
-- - version NULL is the working copy; a number is the kept version (tax_plan_versions) it was
--   frozen with. A kept version's layout never changes: the app may update the working copy only
--   (a restrictive policy), and it deletes nothing.
-- - One working copy per plan: a plain unique index treats NULL versions as different, so it is
--   NULLS NOT DISTINCT (PostgreSQL 15 and later; local and RDS run 16).
-- - content is a JSON object of at most 512 KiB as text. Pictures are not in it, only their ids:
--   the files are under the firm's own S3 prefix (tenant/{business_id}/...).
-- - The plan, the kept version and the member who saved it are all the same firm's (composite
--   keys), RESTRICT on delete. Nothing existing changes, so there is no backfill.

-- CreateTable
CREATE TABLE "tax_plan_layouts" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "version" INTEGER,
    "content" JSONB NOT NULL,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tax_plan_layouts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tax_plan_layouts_version_check" CHECK ("version" IS NULL OR "version" >= 1),
    CONSTRAINT "tax_plan_layouts_content_check" CHECK (jsonb_typeof("content") = 'object' AND octet_length("content"::text) <= 524288)
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_plan_layouts_business_id_plan_id_version_key" ON "tax_plan_layouts"("business_id", "plan_id", "version") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "tax_plan_layouts" ADD CONSTRAINT "tax_plan_layouts_business_id_plan_id_fkey" FOREIGN KEY ("business_id", "plan_id") REFERENCES "tax_plans"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_plan_layouts" ADD CONSTRAINT "tax_plan_layouts_business_id_plan_id_version_fkey" FOREIGN KEY ("business_id", "plan_id", "version") REFERENCES "tax_plan_versions"("business_id", "plan_id", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_plan_layouts" ADD CONSTRAINT "tax_plan_layouts_business_id_updated_by_user_id_fkey" FOREIGN KEY ("business_id", "updated_by_user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Grants, RLS, policies ----------
-- The same tenant policy as the other firm tables. No DELETE: a layout is saved over, never
-- removed. UPDATE reaches the working copy only, so a kept version's layout stays as it was kept.
GRANT SELECT, INSERT, UPDATE ON "tax_plan_layouts" TO firmivra_app;
ALTER TABLE "tax_plan_layouts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tax_plan_layouts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tax_plan_layouts_business" ON "tax_plan_layouts"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
CREATE POLICY "tax_plan_layouts_working_copy_only" ON "tax_plan_layouts" AS RESTRICTIVE FOR UPDATE
  USING ("version" IS NULL)
  WITH CHECK ("version" IS NULL);
