-- Tax Planning Review 3 (approved by Rasel for dev, Dec 23, firmivra-team#93): three additive
-- changes in one migration.
-- - R13: tax_plans.custom_goals, the client's own goals in their own words (any number up to 20,
--   where other_goal holds one). Backfilled from other_goal, which stays for now.
-- - R04: tax_plan_documents.shared_with_client, whether the client sees a file attached to the
--   plan. Off by default, so no existing file becomes visible.
-- - R11-R12: tax_plan_approvals.manual_method, how a manual approval reached the firm. Required
--   for MANUAL, null for PORTAL.

-- CreateEnum
CREATE TYPE "TaxPlanApprovalManualMethod" AS ENUM ('EMAIL', 'PHONE', 'IN_PERSON', 'SIGNED_DOCUMENT', 'OTHER');

-- AlterTable
ALTER TABLE "tax_plans" ADD COLUMN     "custom_goals" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "tax_plan_documents" ADD COLUMN     "shared_with_client" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "tax_plan_approvals" ADD COLUMN     "manual_method" "TaxPlanApprovalManualMethod";

-- ---------- Existing rows ----------
-- Each firm in its own scope: under forced RLS an owner role that doesn't bypass it (RDS) would
-- see no rows.
-- A plan's one "Other" goal becomes its first custom goal. tax_plans_rules refuses any change to a
-- CLOSED plan, so it is off for this one statement; nothing else about a plan changes here.
-- A manual approval recorded before this column has no method on record (only its note), so it
-- becomes OTHER; the note keeps what staff wrote.
ALTER TABLE tax_plans DISABLE TRIGGER tax_plans_rules;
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
    UPDATE tax_plans
       SET custom_goals = ARRAY[other_goal]
     WHERE business_id = firm AND other_goal IS NOT NULL;
    UPDATE tax_plan_approvals
       SET manual_method = 'OTHER'
     WHERE business_id = firm AND method = 'MANUAL' AND manual_method IS NULL;
  END LOOP;
  PERFORM set_config('app.scope', '', true);
  PERFORM set_config('app.current_business_id', '', true);
END
$$;
ALTER TABLE tax_plans ENABLE TRIGGER tax_plans_rules;

-- ---------- Data rules Prisma cannot express ----------
-- A plan's custom goals: each has something in it and at most 200 characters (as other_goal), and
-- no two are the same ignoring case and the spaces around them.
CREATE FUNCTION tax_plan_custom_goals_ok(items text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  AS $$
    SELECT array_position(items, NULL) IS NULL
       AND NOT EXISTS (SELECT 1 FROM unnest(items) AS g
                        WHERE btrim(g) = '' OR char_length(g) > 200)
       AND cardinality(items) = (SELECT count(DISTINCT lower(btrim(g))) FROM unnest(items) AS g)
  $$;

ALTER TABLE tax_plans ADD CONSTRAINT tax_plans_custom_goals
  CHECK (cardinality(custom_goals) <= 20 AND tax_plan_custom_goals_ok(custom_goals));

-- The method goes with a manual approval, and only with it.
ALTER TABLE tax_plan_approvals ADD CONSTRAINT tax_plan_approvals_manual_method
  CHECK ((method = 'MANUAL') = (manual_method IS NOT NULL));
