-- Reports Review 3 rows 02, 03 and 17 (approved by Rasel for dev, Dec 27, firmivra-team#86):
-- two new enum values. They are in a migration of their own because PostgreSQL does not let the
-- transaction that adds an enum value use it, and the next migration's checks do.

-- AlterEnum
ALTER TYPE "ReportFrequency" ADD VALUE 'CUSTOM';

-- AlterEnum
ALTER TYPE "ReportRunStatus" ADD VALUE 'CANCELED';
