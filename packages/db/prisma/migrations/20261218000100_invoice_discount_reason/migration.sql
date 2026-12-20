ALTER TABLE "invoices"
  ADD COLUMN "discount_reason" text;

ALTER TABLE "recurring_invoices"
  ADD COLUMN "discount_reason" text;

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_discount_reason_check"
  CHECK (
    "discount_reason" IS NULL OR
    char_length(btrim("discount_reason")) BETWEEN 1 AND 200
  );

ALTER TABLE "recurring_invoices"
  ADD CONSTRAINT "recurring_invoices_discount_reason_check"
  CHECK (
    "discount_reason" IS NULL OR
    char_length(btrim("discount_reason")) BETWEEN 1 AND 200
  );
