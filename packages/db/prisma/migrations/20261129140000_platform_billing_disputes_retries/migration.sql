-- CreateEnum
CREATE TYPE "PlatformPaymentAttemptStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "PlatformDisputeStatus" AS ENUM ('NEEDS_RESPONSE', 'UNDER_REVIEW', 'WON', 'LOST', 'ACCEPTED', 'CLOSED');

-- AlterTable
ALTER TABLE "platform_invoices" ADD COLUMN "next_retry_date" DATE;
ALTER TABLE "platform_invoices" ADD COLUMN "retry_attempt_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "platform_invoices" ADD COLUMN "contact_firm" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "platform_payment_attempts" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "status" "PlatformPaymentAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "failure_reason" TEXT,
    "payment_id" UUID,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "attempted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_disputes" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "payment_id" UUID,
    "processor_ref" TEXT,
    "amount_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "status" "PlatformDisputeStatus" NOT NULL DEFAULT 'NEEDS_RESPONSE',
    "reason" TEXT NOT NULL,
    "evidence_due_by" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "notes" TEXT,
    "evidence" JSONB NOT NULL DEFAULT '[]',
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_disputes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_payment_attempts_business_id_invoice_id_idx" ON "platform_payment_attempts"("business_id", "invoice_id");
CREATE INDEX "platform_payment_attempts_status_scheduled_at_idx" ON "platform_payment_attempts"("status", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "platform_disputes_processor_ref_key" ON "platform_disputes"("processor_ref");
CREATE INDEX "platform_disputes_business_id_status_idx" ON "platform_disputes"("business_id", "status");
CREATE INDEX "platform_disputes_invoice_id_idx" ON "platform_disputes"("invoice_id");

-- AddForeignKey
ALTER TABLE "platform_payment_attempts" ADD CONSTRAINT "platform_payment_attempts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "platform_payment_attempts" ADD CONSTRAINT "platform_payment_attempts_business_id_invoice_id_fkey" FOREIGN KEY ("business_id", "invoice_id") REFERENCES "platform_invoices"("business_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "platform_payment_attempts" ADD CONSTRAINT "platform_payment_attempts_business_id_payment_id_fkey" FOREIGN KEY ("business_id", "payment_id") REFERENCES "platform_payments"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_disputes" ADD CONSTRAINT "platform_disputes_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "platform_disputes" ADD CONSTRAINT "platform_disputes_business_id_invoice_id_fkey" FOREIGN KEY ("business_id", "invoice_id") REFERENCES "platform_invoices"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "platform_disputes" ADD CONSTRAINT "platform_disputes_business_id_payment_id_fkey" FOREIGN KEY ("business_id", "payment_id") REFERENCES "platform_payments"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS & Grants
ALTER TABLE "platform_payment_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_payment_attempts" FORCE ROW LEVEL SECURITY;

ALTER TABLE "platform_disputes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_disputes" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON "platform_payment_attempts", "platform_disputes" TO firmivra_app;

CREATE POLICY platform_payment_attempts_staff ON platform_payment_attempts FOR ALL
  USING (app_is_billing_staff()) WITH CHECK (app_is_billing_staff());

CREATE POLICY platform_disputes_staff ON platform_disputes FOR ALL
  USING (app_is_billing_staff()) WITH CHECK (app_is_billing_staff());

CREATE POLICY platform_payment_attempts_firm_read ON platform_payment_attempts FOR SELECT
  USING (app_is_billed_firm(business_id));

CREATE POLICY platform_disputes_firm_read ON platform_disputes FOR SELECT
  USING (app_is_billed_firm(business_id));

-- SA-BIL-R2: Migrate stored billing template tokens to standard single-brace placeholders
UPDATE "platform_billing_settings"
SET "templates" = jsonb_build_object(
  'INVOICE', jsonb_build_object(
    'name', 'Invoice',
    'subject', 'Invoice {invoice_number} from Firmivra',
    'body', E'Hello {client_name},\n\nYour invoice {invoice_number} for {amount} is due on {due_date}.\n\nThank you,\nFirmivra'
  ),
  'ESTIMATE', jsonb_build_object(
    'name', 'Estimate',
    'subject', 'Estimate {estimate_number} from Firmivra',
    'body', E'Hello {client_name},\n\nHere is estimate {estimate_number} for {amount}, valid until {expirationDate}.\n\nFirmivra'
  ),
  'RECEIPT', jsonb_build_object(
    'name', 'Payment receipt',
    'subject', 'Receipt for invoice {invoice_number}',
    'body', E'Hello {client_name},\n\nWe received your payment of {amount}. Thank you.\n\nFirmivra'
  ),
  'CREDIT_NOTE', jsonb_build_object(
    'name', 'Credit note',
    'subject', 'Credit note {credit_note_number} from Firmivra',
    'body', E'Hello {client_name},\n\nA credit of {amount} is available on your account.\n\nFirmivra'
  ),
  'PAYMENT_REMINDER', jsonb_build_object(
    'name', 'Payment reminder',
    'subject', 'Reminder: invoice {invoice_number} is due',
    'body', E'Hello {client_name},\n\nInvoice {invoice_number} for {amount} is due on {due_date}.\n\nFirmivra'
  ),
  'REFUND_CONFIRMATION', jsonb_build_object(
    'name', 'Refund confirmation',
    'subject', 'Your refund of {amount}',
    'body', E'Hello {client_name},\n\nWe refunded {amount} to your original payment method.\n\nFirmivra'
  )
)
WHERE "id" = 1;
