-- Templates Review 3 (FIR-75), approved for dev on Dec 31.

-- R3-R05: the announcement choice a person makes at sign-up. There is no client record yet, so it
-- waits here; approval turns true into opt-out rows (communication_opt_outs). Existing accounts
-- never made the choice: false.
ALTER TABLE "client_accounts" ADD COLUMN "announcement_opt_out" BOOLEAN NOT NULL DEFAULT false;

-- M17: the firm's own message in a scheduled report's email. Empty means the standard email.
ALTER TABLE "report_schedules" ADD COLUMN "delivery_message" TEXT;
ALTER TABLE report_schedules ADD CONSTRAINT report_schedules_delivery_message
  CHECK (delivery_message IS NULL
    OR (btrim(delivery_message) <> '' AND length(delivery_message) <= 2000));
