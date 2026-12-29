-- Client Portal Review 3 R16 (approved by Rasel for dev, Dec 27, 2026): a new table,
-- appointment_type_staff, the staff members clients can book for an appointment type.
-- - No rows for a type: every active staff member can be booked, as before. So nothing changes for
--   any existing type, and there is no backfill.
-- - The type and the member are the same firm's (composite keys), RESTRICT on delete.
-- - Rows are added and removed, never changed (the audit log keeps the history).

-- CreateTable
CREATE TABLE "appointment_type_staff" (
    "business_id" UUID NOT NULL,
    "appointment_type_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_type_staff_pkey" PRIMARY KEY ("appointment_type_id","user_id")
);

-- CreateIndex
CREATE INDEX "appointment_type_staff_business_id_user_id_idx" ON "appointment_type_staff"("business_id", "user_id");

-- AddForeignKey
ALTER TABLE "appointment_type_staff" ADD CONSTRAINT "appointment_type_staff_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_type_staff" ADD CONSTRAINT "appointment_type_staff_business_id_appointment_type_id_fkey" FOREIGN KEY ("business_id", "appointment_type_id") REFERENCES "appointment_types"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_type_staff" ADD CONSTRAINT "appointment_type_staff_business_id_user_id_fkey" FOREIGN KEY ("business_id", "user_id") REFERENCES "memberships"("business_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------- Grants and RLS ----------

GRANT SELECT, INSERT, DELETE ON "appointment_type_staff" TO firmivra_app;
ALTER TABLE "appointment_type_staff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "appointment_type_staff" FORCE ROW LEVEL SECURITY;
CREATE POLICY "appointment_type_staff_business" ON "appointment_type_staff"
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
