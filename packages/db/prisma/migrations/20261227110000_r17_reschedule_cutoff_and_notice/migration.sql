-- Client Portal Review 3 R17 (approved Dec 26, dev only):
-- the firm's own rule for moving an appointment, apart from canceling it.
-- - cancel_cutoff_hours becomes reschedule_cutoff_hours: clients reschedule until this many hours
--   before the start. Default 0 (until the start), and every type goes to 0: the portal already
--   works that way for every type (nothing read the old column), so no client loses a change they
--   can make today. Canceling has no column: a client can cancel any time before the start.
-- - reschedule_notice_hours (new): the new time starts at least this many hours from now. Default 0
--   (nothing on top of the type's min_notice_minutes).
-- RLS and grants are table-wide and unchanged.

ALTER TABLE "appointment_types" RENAME COLUMN "cancel_cutoff_hours" TO "reschedule_cutoff_hours";
ALTER TABLE "appointment_types" RENAME CONSTRAINT "appointment_types_cancel_cutoff_hours"
  TO "appointment_types_reschedule_cutoff_hours";
ALTER TABLE "appointment_types" ALTER COLUMN "reschedule_cutoff_hours" SET DEFAULT 0;
ALTER TABLE "appointment_types" ADD COLUMN     "reschedule_notice_hours" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "appointment_types" ADD CONSTRAINT "appointment_types_reschedule_notice_hours"
  CHECK ("reschedule_notice_hours" BETWEEN 0 AND 720);

-- Row security is forced on the table, so each firm's rows are set in that firm's own scope.
DO $$
DECLARE
  firms uuid[];
  firm uuid;
BEGIN
  PERFORM set_config('app.scope', 'platform', true);
  SELECT coalesce(array_agg(id), '{}') INTO firms FROM businesses;
  FOREACH firm IN ARRAY firms LOOP
    PERFORM set_config('app.scope', 'business', true);
    PERFORM set_config('app.current_business_id', firm::text, true);
    UPDATE appointment_types SET reschedule_cutoff_hours = 0
     WHERE business_id = firm AND reschedule_cutoff_hours <> 0;
  END LOOP;
  PERFORM set_config('app.scope', '', true);
  PERFORM set_config('app.current_business_id', '', true);
END
$$;
