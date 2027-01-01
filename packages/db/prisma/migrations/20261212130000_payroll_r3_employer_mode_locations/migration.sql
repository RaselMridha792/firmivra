-- Payroll Review 3 (Flow-N4, Dec 12): employer and firm modes. FIRM (the default, what every firm
-- has today) runs payroll for separate client companies. EMPLOYER runs the company's own payroll
-- across its locations: each payroll client is then a legal employer with its provider account,
-- and its work locations belong to it. A location is never an employer of its own.

CREATE TYPE "PayrollMode" AS ENUM ('FIRM', 'EMPLOYER');

ALTER TABLE "payroll_settings" ADD COLUMN "mode" "PayrollMode" NOT NULL DEFAULT 'FIRM';

ALTER TABLE "payroll_workers" ADD COLUMN "location_id" UUID;

CREATE TABLE "payroll_locations" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "payroll_client_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "state" CHAR(2) NOT NULL,
    "city" TEXT,
    "assigned_user_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_locations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "payroll_locations_business_id_payroll_client_id_idx" ON "payroll_locations"("business_id", "payroll_client_id");
CREATE UNIQUE INDEX "payroll_locations_business_id_id_key" ON "payroll_locations"("business_id", "id");
CREATE UNIQUE INDEX "payroll_locations_business_id_payroll_client_id_id_key" ON "payroll_locations"("business_id", "payroll_client_id", "id");

ALTER TABLE "payroll_locations" ADD CONSTRAINT "payroll_locations_business_id_payroll_client_id_fkey" FOREIGN KEY ("business_id", "payroll_client_id") REFERENCES "payroll_clients"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A worker's location is always one of the worker's own employer: the key carries the employer.
ALTER TABLE "payroll_workers" ADD CONSTRAINT "payroll_workers_business_id_payroll_client_id_location_id_fkey" FOREIGN KEY ("business_id", "payroll_client_id", "location_id") REFERENCES "payroll_locations"("business_id", "payroll_client_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX payroll_workers_location ON payroll_workers (business_id, location_id) WHERE location_id IS NOT NULL;

-- One open location per name and employer (case and spaces ignored); a US state code; short text.
CREATE UNIQUE INDEX payroll_locations_one_name_per_employer
  ON payroll_locations (business_id, payroll_client_id, lower(btrim(name)))
  WHERE archived_at IS NULL;
ALTER TABLE payroll_locations ADD CONSTRAINT payroll_locations_fields
  CHECK (esign_text_ok(name, 120)
         AND state ~ '^[A-Z]{2}$'
         AND (city IS NULL OR esign_text_ok(city, 120)));

-- The employer of a location never changes, and an archived location stays archived.
CREATE FUNCTION payroll_locations_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.business_id <> OLD.business_id OR NEW.payroll_client_id <> OLD.payroll_client_id THEN
    RAISE EXCEPTION 'payroll locations: a location belongs to one employer for good'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    RAISE EXCEPTION 'payroll locations: an archived location stays archived'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payroll_locations_rules BEFORE UPDATE ON payroll_locations
  FOR EACH ROW EXECUTE FUNCTION payroll_locations_rules();

GRANT SELECT, INSERT, UPDATE ON payroll_locations TO firmivra_app;
ALTER TABLE payroll_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY payroll_locations_tenant ON payroll_locations
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
