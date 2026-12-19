-- Automations Review 3 R03 (approved by Rasel on Dec 17): firm-defined client fields and
-- normalized incoming integration events. Client values stay in client_profiles.custom_fields;
-- provider payloads and identifiers are not stored, only an event code and a hashed dedupe key.

CREATE TYPE "AutomationCustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'BOOLEAN');

CREATE TABLE "automation_custom_fields" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "label_key" TEXT NOT NULL,
    "value_type" "AutomationCustomFieldType" NOT NULL,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "automation_custom_fields_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "automation_custom_fields_business_id_id_key"
  ON "automation_custom_fields"("business_id", "id");
CREATE UNIQUE INDEX "automation_custom_fields_business_id_key_key"
  ON "automation_custom_fields"("business_id", "key");
CREATE UNIQUE INDEX "automation_custom_fields_business_id_label_key_key"
  ON "automation_custom_fields"("business_id", "label_key");
CREATE INDEX "automation_custom_fields_business_id_archived_at_label_idx"
  ON "automation_custom_fields"("business_id", "archived_at", "label");
ALTER TABLE "automation_custom_fields"
  ADD CONSTRAINT "automation_custom_fields_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_custom_fields"
  ADD CONSTRAINT "automation_custom_fields_shape"
  CHECK ("key" ~ '^[a-z][a-zA-Z0-9_]{0,39}$'
     AND char_length(btrim("label")) BETWEEN 1 AND 80
     AND "label" = btrim("label"));
GRANT SELECT, INSERT, UPDATE ON "automation_custom_fields" TO firmivra_app;
REVOKE DELETE ON "automation_custom_fields" FROM firmivra_app;
ALTER TABLE "automation_custom_fields" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "automation_custom_fields" FORCE ROW LEVEL SECURITY;
CREATE POLICY automation_custom_fields_business ON "automation_custom_fields"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());

CREATE TABLE "automation_integration_events" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "provider_event_hash" CHAR(64) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "automation_integration_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "automation_integration_events_business_id_connection_id_provider_event_hash_key"
  ON "automation_integration_events"("business_id", "connection_id", "provider_event_hash");
CREATE INDEX "automation_integration_events_business_id_received_at_id_idx"
  ON "automation_integration_events"("business_id", "received_at", "id");
CREATE INDEX "automation_integration_events_business_id_event_type_received_at_idx"
  ON "automation_integration_events"("business_id", "event_type", "received_at");
CREATE INDEX "automation_integration_events_business_id_client_id_received_at_idx"
  ON "automation_integration_events"("business_id", "client_id", "received_at");
ALTER TABLE "automation_integration_events"
  ADD CONSTRAINT "automation_integration_events_business_id_fkey"
  FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_integration_events"
  ADD CONSTRAINT "automation_integration_events_business_id_connection_id_fkey"
  FOREIGN KEY ("business_id", "connection_id")
  REFERENCES "integration_connections"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_integration_events"
  ADD CONSTRAINT "automation_integration_events_business_id_client_id_fkey"
  FOREIGN KEY ("business_id", "client_id")
  REFERENCES "clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_integration_events"
  ADD CONSTRAINT "automation_integration_events_shape"
  CHECK ("event_type" ~ '^[a-z][a-z0-9_.-]{0,99}$'
     AND "provider_event_hash" ~ '^[0-9a-f]{64}$');
GRANT SELECT, INSERT ON "automation_integration_events" TO firmivra_app;
REVOKE UPDATE, DELETE ON "automation_integration_events" FROM firmivra_app;
ALTER TABLE "automation_integration_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "automation_integration_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY automation_integration_events_business ON "automation_integration_events"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
