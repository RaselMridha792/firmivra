-- Clients Review 3 R01 (the lead's Dec 28 approval on #84): an email delivery confirmed or
-- bounced by the provider's own event. In a migration of their own: Postgres can't use a new enum
-- value in the transaction that adds it.

ALTER TYPE "DeliveryStatus" ADD VALUE 'DELIVERED';
ALTER TYPE "DeliveryStatus" ADD VALUE 'BOUNCED';
