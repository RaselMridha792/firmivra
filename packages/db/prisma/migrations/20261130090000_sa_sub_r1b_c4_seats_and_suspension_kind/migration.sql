-- SA-SUB-R1b and SA-SUB-C4 (Nov 30, the lead's go-ahead; plan in firmivra-team issue 46).
-- Two additive columns, no new function or policy: nothing reads across firms that didn't before.

-- ---------- SA-SUB-R1b: open invitations in the daily firm rollup ----------
-- The rollups job already reads each firm's memberships in that firm's own scope; it now also
-- counts the INVITED members whose invite was still open at the day's end. Counts only.
-- AlterTable
ALTER TABLE "platform_firm_metrics_daily" ADD COLUMN "pending_invites" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE platform_firm_metrics_daily ADD CONSTRAINT platform_firm_metrics_daily_pending_invites
  CHECK (pending_invites >= 0);

-- ---------- SA-SUB-C4: the suspension kind, stored ----------
-- CreateEnum
CREATE TYPE "PlatformSuspensionKind" AS ENUM ('PAUSE', 'ADMIN', 'NONPAYMENT');

-- AlterTable
ALTER TABLE "platform_firm_subscriptions" ADD COLUMN "suspension_kind" "PlatformSuspensionKind";

-- A kind only while suspended. No backfill: under forced row-level security a migration can't
-- read the audit rows that hold older kinds, so a row suspended before this keeps a null kind and
-- the API keeps reading it the way it did (its Suspend audit row, else Past Due → NONPAYMENT).
ALTER TABLE platform_firm_subscriptions ADD CONSTRAINT platform_firm_subscriptions_suspension_kind
  CHECK (suspension_kind IS NULL OR status = 'SUSPENDED');
