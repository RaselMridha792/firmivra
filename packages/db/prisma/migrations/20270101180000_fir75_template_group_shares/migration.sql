-- Templates Review 3 R3-R09 (FIR-75): share a template with a whole group, approved for dev on
-- Jan 1. Sharing with people by name (message_template_shares) stays as it is.

-- CreateTable
CREATE TABLE "message_template_group_shares" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "office_id" UUID,
    "role" "MembershipRole",
    "team_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_template_group_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "message_template_group_shares_business_id_office_id_idx" ON "message_template_group_shares"("business_id", "office_id");

-- CreateIndex
CREATE INDEX "message_template_group_shares_business_id_team_id_idx" ON "message_template_group_shares"("business_id", "team_id");

-- CreateIndex
CREATE INDEX "message_template_group_shares_business_id_role_idx" ON "message_template_group_shares"("business_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "message_template_group_shares_template_id_office_id_key" ON "message_template_group_shares"("template_id", "office_id");

-- CreateIndex
CREATE UNIQUE INDEX "message_template_group_shares_template_id_role_key" ON "message_template_group_shares"("template_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "message_template_group_shares_template_id_team_id_key" ON "message_template_group_shares"("template_id", "team_id");

-- AddForeignKey
ALTER TABLE "message_template_group_shares" ADD CONSTRAINT "message_template_group_shares_business_id_template_id_fkey" FOREIGN KEY ("business_id", "template_id") REFERENCES "message_templates"("business_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_template_group_shares" ADD CONSTRAINT "message_template_group_shares_business_id_office_id_fkey" FOREIGN KEY ("business_id", "office_id") REFERENCES "firm_offices"("business_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_template_group_shares" ADD CONSTRAINT "message_template_group_shares_business_id_team_id_fkey" FOREIGN KEY ("business_id", "team_id") REFERENCES "teams"("business_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Exactly one group per row: a location, a role or a team.
ALTER TABLE message_template_group_shares ADD CONSTRAINT message_template_group_shares_one_group
  CHECK (num_nonnulls(office_id, role, team_id) = 1);

-- Rows are added and removed, never changed.
GRANT SELECT, INSERT, DELETE ON message_template_group_shares TO firmivra_app;

ALTER TABLE message_template_group_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_template_group_shares FORCE ROW LEVEL SECURITY;
CREATE POLICY message_template_group_shares_business ON message_template_group_shares
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
