-- Staff Review 3 R05 and R06 (approved by the owner for dev, Dec 23): a staff member's profile photo
-- and an explicit on/off switch for the workload limit.
-- Safe on dev: both columns are new, one nullable and one with a constant default (no rewrite). The
-- backfill runs per firm because RLS is forced and the migration role does not bypass it on RDS.

-- R05: the key of the member's photo in the firm's own storage prefix, the same rule as
-- firm_offices.photo_key. Per firm, so My Profile and Edit Staff change the same row.
ALTER TABLE "memberships" ADD COLUMN "photo_key" TEXT;
ALTER TABLE memberships ADD CONSTRAINT memberships_photo_key
  CHECK (photo_key IS NULL OR (starts_with(photo_key, 'tenant/' || business_id || '/staff-photos/')
    AND photo_key ~ '^[A-Za-z0-9/._-]+$' AND photo_key !~ '(^|/)\.\.?(/|$)'));

-- R06: until now the warning depended only on max_workload being set, so turning it off meant
-- deleting the saved number. Off: no warning. On: a warning when an assignment goes over, never a
-- block. "Can receive new client assignments" (accepts_new_clients) stays separate.
ALTER TABLE "staff_profiles" ADD COLUMN "workload_limit_enabled" BOOLEAN NOT NULL DEFAULT false;

-- Members with a saved maximum keep today's warning.
DO $$
DECLARE
  firm uuid;
  firms uuid[];
BEGIN
  PERFORM set_config('app.scope', 'platform', true);
  SELECT coalesce(array_agg(id), '{}') INTO firms FROM businesses;
  FOREACH firm IN ARRAY firms LOOP
    PERFORM set_config('app.scope', 'business', true);
    PERFORM set_config('app.current_business_id', firm::text, true);
    UPDATE staff_profiles SET workload_limit_enabled = true
     WHERE business_id = firm AND max_workload IS NOT NULL AND NOT workload_limit_enabled;
  END LOOP;
  PERFORM set_config('app.scope', '', true);
  PERFORM set_config('app.current_business_id', '', true);
END
$$;

ALTER TABLE staff_profiles ADD CONSTRAINT staff_profiles_workload_limit
  CHECK (NOT workload_limit_enabled OR max_workload IS NOT NULL);
