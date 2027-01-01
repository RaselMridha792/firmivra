-- Business Advisory BA-12 (FIR-77) and Firm Sign FS-014 (FIR-71), approved for dev on Jan 1.

-- BA-12: the assumptions behind a recommendation's projected impact, in the firm's own words.
-- Empty on every recommendation made before.
ALTER TABLE "advisory_recommendations" ADD COLUMN "assumptions" TEXT;
ALTER TABLE advisory_recommendations ADD CONSTRAINT advisory_recommendations_assumptions
  CHECK (assumptions IS NULL OR esign_text_ok(assumptions, 1000));

-- FS-014: read receipts are on for a firm until it turns them off. Only the default changes: a firm
-- that has saved its message settings keeps what it has.
ALTER TABLE "message_settings" ALTER COLUMN "read_receipts_enabled" SET DEFAULT true;
