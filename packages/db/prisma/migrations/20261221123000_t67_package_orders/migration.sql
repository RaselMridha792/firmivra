-- C (T67): package orders, including idempotent test and $0 checkout records.
CREATE TYPE "PackageOrderStatus" AS ENUM ('AWAITING_PAYMENT', 'PAID', 'CANCELLED');

CREATE TABLE "package_orders" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "package_id" UUID NOT NULL,
  "promotion_id" UUID,
  "invoice_id" UUID,
  "entity_id" UUID,
  "add_ons" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "subtotal_cents" INTEGER NOT NULL,
  "discount_cents" INTEGER NOT NULL DEFAULT 0,
  "discount_reason" TEXT,
  "tax_cents" INTEGER NOT NULL DEFAULT 0,
  "total_cents" INTEGER NOT NULL,
  "status" "PackageOrderStatus" NOT NULL DEFAULT 'AWAITING_PAYMENT',
  "is_test" BOOLEAN NOT NULL DEFAULT false,
  "idempotency_key" UUID NOT NULL,
  "placed_by_user_id" UUID,
  "paid_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "package_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "package_orders_business_id_fkey" FOREIGN KEY ("business_id")
    REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "package_orders_business_id_client_id_fkey" FOREIGN KEY ("business_id", "client_id")
    REFERENCES "clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "package_orders_business_id_package_id_fkey" FOREIGN KEY ("business_id", "package_id")
    REFERENCES "service_packages"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "package_orders_business_id_promotion_id_fkey" FOREIGN KEY ("business_id", "promotion_id")
    REFERENCES "promotions"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "package_orders_business_id_invoice_id_fkey" FOREIGN KEY ("business_id", "invoice_id")
    REFERENCES "invoices"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "package_orders_business_id_entity_id_fkey" FOREIGN KEY ("business_id", "entity_id")
    REFERENCES "business_entities"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "package_orders_add_ons_array" CHECK (jsonb_typeof("add_ons") = 'array'),
  CONSTRAINT "package_orders_subtotal_nonnegative" CHECK ("subtotal_cents" >= 0),
  CONSTRAINT "package_orders_discount_nonnegative" CHECK ("discount_cents" >= 0),
  CONSTRAINT "package_orders_tax_nonnegative" CHECK ("tax_cents" >= 0),
  CONSTRAINT "package_orders_total_nonnegative" CHECK ("total_cents" >= 0),
  CONSTRAINT "package_orders_discount_within_subtotal" CHECK ("discount_cents" <= "subtotal_cents"),
  CONSTRAINT "package_orders_total_matches_parts"
    CHECK ("total_cents" = "subtotal_cents" - "discount_cents" + "tax_cents"),
  CONSTRAINT "package_orders_paid_at_matches_status"
    CHECK (("status" = 'PAID') = ("paid_at" IS NOT NULL)),
  CONSTRAINT "package_orders_zero_total_is_not_waiting"
    CHECK ("total_cents" > 0 OR "status" <> 'AWAITING_PAYMENT'),
  CONSTRAINT "package_orders_test_invoice_status"
    CHECK (("is_test" AND "invoice_id" IS NULL AND "status" <> 'AWAITING_PAYMENT')
      OR (NOT "is_test" AND "invoice_id" IS NOT NULL)),
  CONSTRAINT "package_orders_business_id_id_key" UNIQUE ("business_id", "id"),
  CONSTRAINT "package_orders_business_id_idempotency_key_key" UNIQUE ("business_id", "idempotency_key"),
  CONSTRAINT "package_orders_business_id_invoice_id_key" UNIQUE ("business_id", "invoice_id")
);

CREATE INDEX "package_orders_business_id_client_id_idx" ON "package_orders"("business_id", "client_id");
CREATE INDEX "package_orders_business_id_package_id_idx" ON "package_orders"("business_id", "package_id");
CREATE INDEX "package_orders_business_id_promotion_id_idx" ON "package_orders"("business_id", "promotion_id");
CREATE INDEX "package_orders_business_id_entity_id_idx" ON "package_orders"("business_id", "entity_id");
CREATE INDEX "package_orders_business_id_is_test_created_at_idx"
  ON "package_orders"("business_id", "is_test", "created_at");

GRANT SELECT, INSERT, UPDATE ON "package_orders" TO firmivra_app;
ALTER TABLE "package_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "package_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY package_orders_business ON "package_orders"
  USING ("business_id" = app_current_business_id())
  WITH CHECK ("business_id" = app_current_business_id());
