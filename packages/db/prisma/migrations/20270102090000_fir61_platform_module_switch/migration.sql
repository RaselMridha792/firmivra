-- New firms get Firm Sign and Calculators when they are approved, and the platform can turn either
-- one on or off for a firm. Until now only the migrate role could (app_set_business_module).
-- The app role still cannot change enabled_modules itself, and a firm's own scope is refused here:
-- only the platform scope, which the API opens for a Super Admin, is accepted. The change, the
-- reason and the firm's audit row are app_set_business_module's.
CREATE FUNCTION app_platform_set_business_module(p_business_id uuid, p_module text,
                                                 p_enabled boolean, p_reason text)
  RETURNS text[]
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF current_setting('app.scope', true) IS DISTINCT FROM 'platform' THEN
    RAISE EXCEPTION 'app_platform_set_business_module: platform scope only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN app_set_business_module(p_business_id, p_module, p_enabled, p_reason);
END
$$;

REVOKE ALL ON FUNCTION app_platform_set_business_module(uuid, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_platform_set_business_module(uuid, text, boolean, text) TO firmivra_app;
