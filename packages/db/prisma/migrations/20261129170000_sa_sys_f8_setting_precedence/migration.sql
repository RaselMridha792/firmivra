-- SA-SYS-F8 (Nov 29, Rasel's go-ahead in firmivra-team issue 60): storage for the settings
-- precedence contract. Level 1, a mandatory platform restriction (platform data, written only by a
-- SUPER_ADMIN with a reason); level 2, a firm's own value and lock (firm data, business scope).
-- Levels 3 and 4 (a user's choice, the default) already live where each setting lives today. The
-- catalog that names the governed settings and the resolver are code (packages/types), not tables.

-- CreateTable
CREATE TABLE "platform_setting_restrictions" (
    "setting_key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_setting_restrictions_pkey" PRIMARY KEY ("setting_key")
);

-- CreateTable
CREATE TABLE "firm_setting_policies" (
    "business_id" UUID NOT NULL,
    "setting_key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "firm_setting_policies_pkey" PRIMARY KEY ("business_id","setting_key")
);

-- CreateIndex
CREATE INDEX "firm_setting_policies_setting_key_idx" ON "firm_setting_policies"("setting_key");

-- AddForeignKey
ALTER TABLE "firm_setting_policies" ADD CONSTRAINT "firm_setting_policies_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A catalog key, a small JSON value, a real reason.
ALTER TABLE platform_setting_restrictions ADD CONSTRAINT platform_setting_restrictions_values
  CHECK (setting_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' AND length(setting_key) <= 80
         AND octet_length(value::text) <= 4096
         AND length(btrim(reason)) BETWEEN 1 AND 500 AND version >= 1);
ALTER TABLE firm_setting_policies ADD CONSTRAINT firm_setting_policies_values
  CHECK (setting_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$' AND length(setting_key) <= 80
         AND octet_length(value::text) <= 4096 AND version >= 1);

-- Every save is a new version; the database stamps who and when. A row keeps its key (and firm).
CREATE FUNCTION platform_setting_restrictions_rules() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.created_at := now();
  ELSE
    IF (NEW.setting_key, NEW.created_at) IS DISTINCT FROM (OLD.setting_key, OLD.created_at) THEN
      RAISE EXCEPTION 'settings precedence: a restriction keeps its setting' USING ERRCODE = 'check_violation';
    END IF;
    NEW.version := OLD.version + 1;
  END IF;
  NEW.updated_at := now();
  NEW.updated_by_user_id := app_current_admin_id();
  RETURN NEW;
END
$$;
CREATE TRIGGER platform_setting_restrictions_rules BEFORE INSERT OR UPDATE ON platform_setting_restrictions
  FOR EACH ROW EXECUTE FUNCTION platform_setting_restrictions_rules();

CREATE FUNCTION firm_setting_policies_rules() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.created_at := now();
  ELSE
    IF (NEW.business_id, NEW.setting_key, NEW.created_at)
       IS DISTINCT FROM (OLD.business_id, OLD.setting_key, OLD.created_at) THEN
      RAISE EXCEPTION 'settings precedence: a firm policy keeps its firm and setting' USING ERRCODE = 'check_violation';
    END IF;
    NEW.version := OLD.version + 1;
  END IF;
  NEW.updated_at := now();
  NEW.updated_by_user_id := app_current_actor_id();
  RETURN NEW;
END
$$;
CREATE TRIGGER firm_setting_policies_rules BEFORE INSERT OR UPDATE ON firm_setting_policies
  FOR EACH ROW EXECUTE FUNCTION firm_setting_policies_rules();

-- ---------- Grants ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_setting_restrictions, firm_setting_policies TO firmivra_app;

-- ---------- Row-level security ----------
ALTER TABLE platform_setting_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_setting_restrictions FORCE ROW LEVEL SECURITY;
ALTER TABLE firm_setting_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE firm_setting_policies FORCE ROW LEVEL SECURITY;

-- Restrictions: the settings team and the platform's own services read them (the API resolves a
-- firm's or user's effective value in platform scope); only a SUPER_ADMIN writes. No firm scope.
CREATE POLICY platform_setting_restrictions_read ON platform_setting_restrictions
  FOR SELECT USING (app_is_settings_team());
CREATE POLICY platform_setting_restrictions_admin_insert ON platform_setting_restrictions
  FOR INSERT WITH CHECK (app_is_admin());
CREATE POLICY platform_setting_restrictions_admin_update ON platform_setting_restrictions
  FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin());
CREATE POLICY platform_setting_restrictions_admin_delete ON platform_setting_restrictions
  FOR DELETE USING (app_is_admin());

-- Firm policies: the firm reads and writes its own rows; the settings team only reads (the A1 map).
CREATE POLICY firm_setting_policies_business ON firm_setting_policies
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
CREATE POLICY firm_setting_policies_team_read ON firm_setting_policies
  FOR SELECT USING (app_is_settings_team());
