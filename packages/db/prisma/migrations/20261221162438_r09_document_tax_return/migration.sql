-- Client Portal Review 3 R09 (owner's approval Dec 17, dev; schema posted on team issue #72, Dec 13):
-- a client's general upload in Tax Returns keeps the return the client picked, so the 2025 Form
-- 1120 link is no longer lost. Today a file reaches a return only through a request made from it
-- (document_requests.tax_return_id).
-- The composite key (business_id, client_id, tax_return_id) lets a file point only at that same
-- client's return in that firm, and a return a file names is never deleted under it. RLS is
-- unchanged: the documents table's business policy covers the new column. Null for every
-- existing row.
-- Safe on dev: one nullable column, one foreign key, one index; no data touched.

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "tax_return_id" UUID;

-- CreateIndex
CREATE INDEX "documents_business_id_tax_return_id_idx" ON "documents"("business_id", "tax_return_id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_business_id_client_id_tax_return_id_fkey" FOREIGN KEY ("business_id", "client_id", "tax_return_id") REFERENCES "tax_returns"("business_id", "client_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
