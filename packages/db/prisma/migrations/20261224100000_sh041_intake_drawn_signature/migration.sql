-- Intake forms guide A SH-04.1 (owner's approval Dec 16, dev; asked on team issue #74, Dec 16): an
-- intake can be signed with a drawn signature. The picture is kept in the signature evidence, as
-- Firm Sign keeps its own (esign_recipients.signature_png, at most 200 KB).
-- r0_intake_agreements allowed typed signing only "until Firm Sign's signature pad; that migration
-- relaxes this": this one replaces intake_signatures_typed. A typed signature works as before.
-- RLS, grants and the insert-only trigger are unchanged and cover the new column.
-- Safe on dev: one nullable column; every existing row is TYPED with no picture, so it passes.

-- AlterTable
ALTER TABLE "intake_signatures" ADD COLUMN     "signature_png" BYTEA;

-- ---------- Data rules Prisma cannot express ----------
-- TYPED has no picture. DRAWN always has one, and signature_text (still required) is the printed
-- name. UPLOADED stays refused for intakes.
ALTER TABLE intake_signatures DROP CONSTRAINT intake_signatures_typed;
ALTER TABLE intake_signatures ADD CONSTRAINT intake_signatures_method
  CHECK (CASE signature_method
           WHEN 'TYPED' THEN signature_png IS NULL
           WHEN 'DRAWN' THEN signature_png IS NOT NULL
             AND app_signature_name_key(signature_text) = app_signature_name_key(printed_name)
           ELSE false END);
-- A PNG by its first 8 bytes, at most 200 KB.
ALTER TABLE intake_signatures ADD CONSTRAINT intake_signatures_png
  CHECK (signature_png IS NULL
         OR (octet_length(signature_png) <= 204800
             AND substring(signature_png FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea));
