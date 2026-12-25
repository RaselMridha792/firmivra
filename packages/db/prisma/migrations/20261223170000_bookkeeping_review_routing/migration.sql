-- Bookkeeping Review 3 (Flow-N4, approved by Rasel Dec 17 on team issue #65): each report and
-- reconciliation names who reviews it.
--   ASSIGNED: the chosen reviewer (never the preparer); an Owner or Admin may also act.
--   SELF:     the preparer approves their own work (Owner and Admin only; the API checks roles).
--   NONE:     no review step: sending it for review approves it (Owner and Admin only).
--   NULL:     not chosen yet: an Owner or Admin approves, exactly as before this change. This keeps
--             today's rows and writers (seeds, older code) working without a silent auto-approve.
--
-- Rows that can still change take the client's reviewer from its bookkeeping profile as ASSIGNED.
-- Frozen rows (a delivered report, a reconciliation in a closed period) stay NULL: their
-- triggers refuse any update, and their review is already over.
CREATE TYPE "ReviewRouting" AS ENUM ('ASSIGNED', 'SELF', 'NONE');

ALTER TABLE bookkeeping_reports
  ADD COLUMN review_routing "ReviewRouting",
  ADD COLUMN reviewer_user_id UUID;
ALTER TABLE bookkeeping_reconciliations
  ADD COLUMN review_routing "ReviewRouting",
  ADD COLUMN reviewer_user_id UUID;

UPDATE bookkeeping_reports r
   SET review_routing = 'ASSIGNED', reviewer_user_id = p.reviewer_user_id
  FROM bookkeeping_profiles p
 WHERE p.business_id = r.business_id
   AND p.engagement_id = r.engagement_id
   AND p.reviewer_user_id IS NOT NULL
   AND r.status <> 'DELIVERED'
   -- Never the person who prepared it: that report stays NULL, for an Owner or Admin.
   AND r.generated_by_user_id IS DISTINCT FROM p.reviewer_user_id;

UPDATE bookkeeping_reconciliations c
   SET review_routing = 'ASSIGNED', reviewer_user_id = p.reviewer_user_id
  FROM bookkeeping_periods pe
  JOIN bookkeeping_profiles p
    ON p.business_id = pe.business_id AND p.engagement_id = pe.engagement_id
 WHERE pe.business_id = c.business_id
   AND pe.id = c.period_id
   AND pe.status <> 'CLOSED'
   AND p.reviewer_user_id IS NOT NULL;

ALTER TABLE bookkeeping_reports
  ADD CONSTRAINT bookkeeping_reports_review_routing
    CHECK ((review_routing IS NOT DISTINCT FROM 'ASSIGNED') = (reviewer_user_id IS NOT NULL)),
  ADD CONSTRAINT bookkeeping_reports_business_id_reviewer_user_id_fkey
    FOREIGN KEY (business_id, reviewer_user_id) REFERENCES memberships(business_id, user_id)
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE bookkeeping_reconciliations
  ADD CONSTRAINT bookkeeping_reconciliations_review_routing
    CHECK ((review_routing IS NOT DISTINCT FROM 'ASSIGNED') = (reviewer_user_id IS NOT NULL)),
  ADD CONSTRAINT bookkeeping_reconciliations_business_id_reviewer_user_id_fkey
    FOREIGN KEY (business_id, reviewer_user_id) REFERENCES memberships(business_id, user_id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX bookkeeping_reports_business_id_reviewer_user_id_idx
  ON bookkeeping_reports(business_id, reviewer_user_id);
CREATE INDEX bookkeeping_reconciliations_business_id_reviewer_user_id_idx
  ON bookkeeping_reconciliations(business_id, reviewer_user_id);
