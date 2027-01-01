-- Templates Review 3 (Rasel's Dec 20 approved-with-changes schema): tenant-scoped tables with
-- composite FKs through (business_id, id), RLS on app_current_business_id(), fixed-value enums,
-- CHECKed JSON columns and updated_at on every table.

CREATE TYPE "OptOutChannel" AS ENUM ('EMAIL', 'SMS', 'PORTAL');
CREATE TYPE "OptOutCategory" AS ENUM ('ANNOUNCEMENT', 'CAMPAIGN');
CREATE TYPE "OptOutSource" AS ENUM ('SIGNUP', 'SETTINGS', 'LINK');
CREATE TYPE "TemplateWorkflowModule" AS ENUM ('TAX', 'BOOKKEEPING');
CREATE TYPE "ServiceTemplateKind" AS ENUM ('INTAKE', 'AGREEMENT', 'WORKFLOW');

-- 1. R3-R02 / M09 / O02: agreement template -> Firm Sign template, with field mapping.
CREATE TABLE "esign_template_links" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "esign_template_id" UUID NOT NULL,
    "field_mapping" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "esign_template_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "esign_template_links_field_mapping_check" CHECK (jsonb_typeof("field_mapping") = 'array'),
    CONSTRAINT "esign_template_links_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "esign_template_links_business_id_template_id_fkey" FOREIGN KEY ("business_id", "template_id") REFERENCES "message_templates"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "esign_template_links_business_id_esign_template_id_fkey" FOREIGN KEY ("business_id", "esign_template_id") REFERENCES "esign_templates"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "esign_template_links_business_id_template_id_idx" ON "esign_template_links"("business_id", "template_id");
CREATE UNIQUE INDEX "esign_template_links_business_id_id_key" ON "esign_template_links"("business_id", "id");
CREATE UNIQUE INDEX "esign_template_links_business_id_template_id_esign_template_key" ON "esign_template_links"("business_id", "template_id", "esign_template_id");

-- 2. R3-R05: named announcement audiences and opt-outs (announcements only, never essential notices).
CREATE TABLE "communication_audience_groups" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "criteria" JSONB NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "communication_audience_groups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "communication_audience_groups_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
    CONSTRAINT "communication_audience_groups_criteria_check" CHECK (jsonb_typeof("criteria") = 'object'),
    CONSTRAINT "communication_audience_groups_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "communication_audience_groups_business_id_created_by_fkey" FOREIGN KEY ("business_id", "created_by") REFERENCES "memberships"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "communication_audience_groups_business_id_created_at_idx" ON "communication_audience_groups"("business_id", "created_at");
CREATE UNIQUE INDEX "communication_audience_groups_business_id_id_key" ON "communication_audience_groups"("business_id", "id");
CREATE UNIQUE INDEX "communication_audience_groups_business_id_lower_name_key" ON "communication_audience_groups"("business_id", lower(btrim("name")));

CREATE TABLE "communication_opt_outs" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "channel" "OptOutChannel" NOT NULL,
    "category" "OptOutCategory" NOT NULL,
    "source" "OptOutSource" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "communication_opt_outs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "communication_opt_outs_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "communication_opt_outs_business_id_client_id_fkey" FOREIGN KEY ("business_id", "client_id") REFERENCES "clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "communication_opt_outs_business_id_channel_category_idx" ON "communication_opt_outs"("business_id", "channel", "category");
CREATE UNIQUE INDEX "communication_opt_outs_business_id_id_key" ON "communication_opt_outs"("business_id", "id");
CREATE UNIQUE INDEX "communication_opt_outs_business_id_client_id_channel_catego_key" ON "communication_opt_outs"("business_id", "client_id", "channel", "category");

-- Only the SHA-256 hash of a no-login unsubscribe token. Expires after 30 days (API), used_at
-- records the single confirmation; opening the link alone never opts anyone out.
CREATE TABLE "announcement_unsubscribe_tokens" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "recipient_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "announcement_unsubscribe_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "announcement_unsubscribe_tokens_hash_check" CHECK (char_length("token_hash") = 64),
    CONSTRAINT "announcement_unsubscribe_tokens_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "announcement_unsubscribe_tokens_business_id_recipient_id_fkey" FOREIGN KEY ("business_id", "recipient_id") REFERENCES "clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "announcement_unsubscribe_tokens_token_hash_key" ON "announcement_unsubscribe_tokens"("token_hash");
CREATE INDEX "announcement_unsubscribe_tokens_business_id_expires_at_idx" ON "announcement_unsubscribe_tokens"("business_id", "expires_at");
CREATE UNIQUE INDEX "announcement_unsubscribe_tokens_business_id_id_key" ON "announcement_unsubscribe_tokens"("business_id", "id");

-- 3. R3-R06 / M11: structure -> workflow link for Tax and Bookkeeping.
CREATE TABLE "template_workflow_links" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "module" "TemplateWorkflowModule" NOT NULL,
    "workflow_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "template_workflow_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "template_workflow_links_workflow_key_check" CHECK (char_length(btrim("workflow_key")) BETWEEN 1 AND 120),
    CONSTRAINT "template_workflow_links_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "template_workflow_links_business_id_template_id_fkey" FOREIGN KEY ("business_id", "template_id") REFERENCES "message_templates"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "template_workflow_links_business_id_module_workflow_key_idx" ON "template_workflow_links"("business_id", "module", "workflow_key");
CREATE UNIQUE INDEX "template_workflow_links_business_id_id_key" ON "template_workflow_links"("business_id", "id");
CREATE UNIQUE INDEX "template_workflow_links_business_id_template_id_module_key" ON "template_workflow_links"("business_id", "template_id", "module");

-- 4. M18: service OR package -> template; exactly one of service_id / package_id must be set.
CREATE TABLE "service_template_links" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "service_id" UUID,
    "package_id" UUID,
    "kind" "ServiceTemplateKind" NOT NULL,
    "template_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_template_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_template_links_exactly_one_target_check" CHECK ((("service_id" IS NULL)::int + ("package_id" IS NULL)::int) = 1),
    CONSTRAINT "service_template_links_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "service_template_links_business_id_service_id_fkey" FOREIGN KEY ("business_id", "service_id") REFERENCES "services"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "service_template_links_business_id_package_id_fkey" FOREIGN KEY ("business_id", "package_id") REFERENCES "service_packages"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "service_template_links_business_id_template_id_fkey" FOREIGN KEY ("business_id", "template_id") REFERENCES "message_templates"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "service_template_links_business_id_service_id_kind_idx" ON "service_template_links"("business_id", "service_id", "kind");
CREATE INDEX "service_template_links_business_id_package_id_kind_idx" ON "service_template_links"("business_id", "package_id", "kind");
CREATE UNIQUE INDEX "service_template_links_business_id_id_key" ON "service_template_links"("business_id", "id");
CREATE UNIQUE INDEX "service_template_links_service_key" ON "service_template_links"("business_id", "service_id", "kind", "template_id") WHERE "service_id" IS NOT NULL;
CREATE UNIQUE INDEX "service_template_links_package_key" ON "service_template_links"("business_id", "package_id", "kind", "template_id") WHERE "package_id" IS NOT NULL;

-- B01: one approval per draft report, not per engagement forever.
CREATE TABLE "bookkeeping_draft_approvals" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "approved_by" UUID NOT NULL,
    "approved_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bookkeeping_draft_approvals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bookkeeping_draft_approvals_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "bookkeeping_draft_approvals_business_id_report_id_fkey" FOREIGN KEY ("business_id", "report_id") REFERENCES "bookkeeping_reports"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "bookkeeping_draft_approvals_business_id_approved_by_fkey" FOREIGN KEY ("business_id", "approved_by") REFERENCES "memberships"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "bookkeeping_draft_approvals_business_id_approved_at_idx" ON "bookkeeping_draft_approvals"("business_id", "approved_at");
CREATE UNIQUE INDEX "bookkeeping_draft_approvals_business_id_id_key" ON "bookkeeping_draft_approvals"("business_id", "id");
CREATE UNIQUE INDEX "bookkeeping_draft_approvals_business_id_report_id_key" ON "bookkeeping_draft_approvals"("business_id", "report_id");

-- RLS and grants the same way as the other firm tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "esign_template_links" TO firmivra_app;
ALTER TABLE "esign_template_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "esign_template_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY "esign_template_links_business" ON "esign_template_links"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON "communication_audience_groups" TO firmivra_app;
ALTER TABLE "communication_audience_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "communication_audience_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY "communication_audience_groups_business" ON "communication_audience_groups"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON "communication_opt_outs" TO firmivra_app;
ALTER TABLE "communication_opt_outs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "communication_opt_outs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "communication_opt_outs_business" ON "communication_opt_outs"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON "announcement_unsubscribe_tokens" TO firmivra_app;
ALTER TABLE "announcement_unsubscribe_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "announcement_unsubscribe_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "announcement_unsubscribe_tokens_business" ON "announcement_unsubscribe_tokens"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON "template_workflow_links" TO firmivra_app;
ALTER TABLE "template_workflow_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "template_workflow_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY "template_workflow_links_business" ON "template_workflow_links"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON "service_template_links" TO firmivra_app;
ALTER TABLE "service_template_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "service_template_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY "service_template_links_business" ON "service_template_links"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON "bookkeeping_draft_approvals" TO firmivra_app;
ALTER TABLE "bookkeeping_draft_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bookkeeping_draft_approvals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "bookkeeping_draft_approvals_business" ON "bookkeeping_draft_approvals"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
