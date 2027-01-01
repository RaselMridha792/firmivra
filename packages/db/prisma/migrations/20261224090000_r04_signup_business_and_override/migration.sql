-- Client Portal Review 3 R04 (owner's approval Dec 16, dev; schema posted on team issue #72, Dec 13):
-- 1. client_accounts keeps what a Business sign-up says about the business (name, address, the answer
--    to "Does the business have an EIN?") until an approval copies it to the client's profile, and a
--    flag for a sign-up whose account type the firm should review. Never an EIN number.
-- 2. A possible match can be overridden: the member and the time are in reviewed_by_user_id and
--    reviewed_at, the reason in rationale, what was checked in evidence, the result in resolution.
-- RLS and grants are unchanged: both tables' business policies cover the new columns.
-- Safe on dev: nullable columns, one column with a constant default, two new enum values; no data
-- touched. Existing sign-ups have no business fields and are not flagged.

-- AlterEnum
ALTER TYPE "SignupCandidateResolution" ADD VALUE 'OVERRIDDEN';

-- AlterEnum
ALTER TYPE "SignupOperationKind" ADD VALUE 'OVERRIDE_MATCH';

-- AlterTable
ALTER TABLE "client_accounts" ADD COLUMN     "business_address_line1" TEXT,
ADD COLUMN     "business_address_line2" TEXT,
ADD COLUMN     "business_city" TEXT,
ADD COLUMN     "business_ein_status" "EinStatus",
ADD COLUMN     "business_name" TEXT,
ADD COLUMN     "business_postal_code" TEXT,
ADD COLUMN     "business_state" TEXT,
ADD COLUMN     "classification_review" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "client_signup_match_candidates" ADD COLUMN     "evidence" TEXT;

-- ---------- Data rules Prisma cannot express ----------
-- Not blank, bounded, no hidden characters; a two-letter state (each passes when NULL).
ALTER TABLE client_accounts ADD CONSTRAINT client_accounts_business_name
  CHECK (btrim(business_name) <> '' AND char_length(business_name) <= 200
         AND app_no_hidden_characters(business_name));
ALTER TABLE client_accounts ADD CONSTRAINT client_accounts_business_address_line1
  CHECK (btrim(business_address_line1) <> '' AND char_length(business_address_line1) <= 200
         AND app_no_hidden_characters(business_address_line1));
ALTER TABLE client_accounts ADD CONSTRAINT client_accounts_business_address_line2
  CHECK (btrim(business_address_line2) <> '' AND char_length(business_address_line2) <= 200
         AND app_no_hidden_characters(business_address_line2));
ALTER TABLE client_accounts ADD CONSTRAINT client_accounts_business_city
  CHECK (btrim(business_city) <> '' AND char_length(business_city) <= 100
         AND app_no_hidden_characters(business_city));
ALTER TABLE client_accounts ADD CONSTRAINT client_accounts_business_state
  CHECK (business_state ~ '^[A-Z]{2}$');
ALTER TABLE client_accounts ADD CONSTRAINT client_accounts_business_postal_code
  CHECK (business_postal_code ~ '^[A-Za-z0-9 -]{3,10}$');

ALTER TABLE client_signup_match_candidates ADD CONSTRAINT client_signup_match_candidates_evidence
  CHECK (btrim(evidence) <> '' AND char_length(evidence) <= 500);
-- An override says why and what was checked; client_signup_match_candidates_reviewed already needs
-- who and when. Compared as text: a new enum value cannot be used in the migration that adds it.
ALTER TABLE client_signup_match_candidates ADD CONSTRAINT client_signup_match_candidates_overridden
  CHECK (resolution::text <> 'OVERRIDDEN'
         OR (rationale IS NOT NULL AND btrim(rationale) <> '' AND evidence IS NOT NULL));
