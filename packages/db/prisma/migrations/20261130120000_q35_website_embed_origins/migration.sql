-- Q35 Website Management: External website origins authorized to embed Firmivra widgets (EMBED_ALLOWED_ORIGINS edge policy).
-- Platform data: Super Admin only.

-- CreateTable
CREATE TABLE "platform_embed_origins" (
    "id" UUID NOT NULL,
    "origin" TEXT NOT NULL,
    "firm_slug" TEXT,
    "firm_name" TEXT,
    "allowed_widgets" TEXT[] NOT NULL DEFAULT ARRAY['booking', 'intake']::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_embed_origins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_embed_origins_origin_key" ON "platform_embed_origins"("origin");
CREATE INDEX "platform_embed_origins_firm_slug_idx" ON "platform_embed_origins"("firm_slug");

-- Check constraint: strict bare https origin without path, credentials, or wildcard
ALTER TABLE "platform_embed_origins" ADD CONSTRAINT "platform_embed_origins_values"
  CHECK ("origin" ~ '^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$' AND length("origin") <= 255
         AND ("status" IN ('ACTIVE', 'PENDING', 'REVOKED')));

-- Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_embed_origins TO firmivra_app;

-- Row-level security
ALTER TABLE platform_embed_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_embed_origins FORCE ROW LEVEL SECURITY;

CREATE POLICY platform_embed_origins_read ON platform_embed_origins
  FOR SELECT USING (app_is_admin() OR app_scope() = 'platform');

CREATE POLICY platform_embed_origins_admin_insert ON platform_embed_origins
  FOR INSERT WITH CHECK (app_is_admin());

CREATE POLICY platform_embed_origins_admin_update ON platform_embed_origins
  FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin());

CREATE POLICY platform_embed_origins_admin_delete ON platform_embed_origins
  FOR DELETE USING (app_is_admin());
