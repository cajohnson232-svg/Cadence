-- 14 Dec 2026: two settings on a shift, for an exam (UT Houston's in-training exam) and the like.
--   countsTowardTotal = false: shown on the schedule as a shift, but not in anyone's shift count, contract, balance or
--                              night share (still busy time: rest, days in a row, hours in 7 days, the 24 hours off)
--   anyInstitution    = true:  open to people at every institution of the group, whatever they are assigned to
ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "countsTowardTotal" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Shift" ADD COLUMN IF NOT EXISTS "anyInstitution" BOOLEAN NOT NULL DEFAULT false;
