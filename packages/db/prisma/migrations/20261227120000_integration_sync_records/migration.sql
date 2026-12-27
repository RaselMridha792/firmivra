-- Integrations Review 3 R11: one row per record a sync handled, so a retry sends only the records
-- that failed. Insert-only: a retry is a new run whose rows name the failed row they retried.
-- Ids, codes and a short fixed message only, never record content or a token.

CREATE TYPE "IntegrationSyncRecordAction" AS ENUM ('ADD', 'UPDATE', 'SKIP');
CREATE TYPE "IntegrationSyncRecordStatus" AS ENUM ('SUCCEEDED', 'FAILED');

-- The key the records' same-firm reference to their run needs.
CREATE UNIQUE INDEX "integration_sync_runs_business_id_id_key" ON "integration_sync_runs"("business_id", "id");

CREATE TABLE "integration_sync_records" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "entity" TEXT NOT NULL,
    "external_id" TEXT,
    "local_id" UUID,
    "action" "IntegrationSyncRecordAction" NOT NULL,
    "status" "IntegrationSyncRecordStatus" NOT NULL,
    "error_code" TEXT,
    "error_message" TEXT,
    "retry_of_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "integration_sync_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "integration_sync_records_business_id_id_key" ON "integration_sync_records"("business_id", "id");
CREATE INDEX "integration_sync_records_business_id_run_id_idx" ON "integration_sync_records"("business_id", "run_id");
CREATE INDEX "integration_sync_records_business_id_connection_id_status_idx" ON "integration_sync_records"("business_id", "connection_id", "status");

ALTER TABLE "integration_sync_records" ADD CONSTRAINT "integration_sync_records_business_id_run_id_fkey" FOREIGN KEY ("business_id", "run_id") REFERENCES "integration_sync_runs"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "integration_sync_records" ADD CONSTRAINT "integration_sync_records_business_id_connection_id_fkey" FOREIGN KEY ("business_id", "connection_id") REFERENCES "integration_connections"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "integration_sync_records" ADD CONSTRAINT "integration_sync_records_business_id_retry_of_id_fkey" FOREIGN KEY ("business_id", "retry_of_id") REFERENCES "integration_sync_records"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE integration_sync_records ADD CONSTRAINT integration_sync_records_values
  CHECK (entity ~ '^[a-z][a-z0-9_]{0,39}$'
         AND (external_id IS NOT NULL OR local_id IS NOT NULL)
         -- An id has no spaces, and never looks like a token or a key.
         AND (external_id IS NULL OR (external_id ~ '^[!-~]{1,255}$'
                                      AND external_id !~ '^(sk_|pk_|rk_|whsec|xox[a-z]-|gh[ps]_|eyJ|[Bb]earer)'))
         AND (status = 'FAILED') = (error_code IS NOT NULL)
         AND (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,59}$')
         AND (error_message IS NULL OR (status = 'FAILED' AND esign_text_ok(error_message, 200)))
         AND (retry_of_id IS NULL OR retry_of_id <> id));

-- A result is a record: added once, never changed or deleted.
GRANT SELECT, INSERT ON integration_sync_records TO firmivra_app;

ALTER TABLE integration_sync_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_sync_records FORCE ROW LEVEL SECURITY;
CREATE POLICY integration_sync_records_business ON integration_sync_records
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
