-- Firm Sign FS-014 (owner's Dec 27 approval on #71): an "email opened" event, kept apart from
-- VIEWED (the document was viewed). Recorded only while the firm's Read receipts setting is On.

ALTER TYPE "EsignEventType" ADD VALUE 'EMAIL_OPENED';
