-- Invoices & Payments Review 3 (approved by Rasel for dev, Dec 24, firmivra-team#89): two additive
-- changes in one migration.
-- - A (R06, R11): tasks.invoice_id and appointments.invoice_id, the invoice a task or an
--   appointment is about. Nullable, one of the firm's own invoices (composite same-firm foreign
--   key), so the screens open the invoice by id and never by a typed number. An invoice is never
--   deleted, so the key is RESTRICT. The API checks that the invoice is the record's client's.
-- - B (R03): invoice_lines.package_id and recurring_invoice_lines.package_id, the package or plan
--   a line came from. Nullable, one of the firm's own packages (composite same-firm foreign key);
--   item_name keeps the name it had then. A package on a line cannot be deleted (RESTRICT): it is
--   archived instead.
-- No backfill: existing rows keep NULL. Additive only (a nullable column needs no table rewrite);
-- policies and grants are table-wide and cover the new columns, so RLS is unchanged.

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "invoice_id" UUID;

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "invoice_id" UUID;

-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "package_id" UUID;

-- AlterTable
ALTER TABLE "recurring_invoice_lines" ADD COLUMN     "package_id" UUID;

-- CreateIndex
CREATE INDEX "tasks_business_id_invoice_id_idx" ON "tasks"("business_id", "invoice_id");

-- CreateIndex
CREATE INDEX "appointments_business_id_invoice_id_idx" ON "appointments"("business_id", "invoice_id");

-- CreateIndex
CREATE INDEX "invoice_lines_business_id_package_id_idx" ON "invoice_lines"("business_id", "package_id");

-- CreateIndex
CREATE INDEX "recurring_invoice_lines_business_id_package_id_idx" ON "recurring_invoice_lines"("business_id", "package_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_business_id_invoice_id_fkey" FOREIGN KEY ("business_id", "invoice_id") REFERENCES "invoices"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_business_id_invoice_id_fkey" FOREIGN KEY ("business_id", "invoice_id") REFERENCES "invoices"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_business_id_package_id_fkey" FOREIGN KEY ("business_id", "package_id") REFERENCES "service_packages"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_invoice_lines" ADD CONSTRAINT "recurring_invoice_lines_business_id_package_id_fkey" FOREIGN KEY ("business_id", "package_id") REFERENCES "service_packages"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
