-- 20 Dec 2026: an adjustment is in shifts or in hours, as the administrator chooses (it used to take the unit of the
-- person's role, so -2 meant two shifts on one role and two hours on another, and changed meaning if the role changed).
-- Existing adjustments keep the meaning they had: the unit of the role the person had in that interval.
ALTER TABLE "ShiftAdjustment" ADD COLUMN IF NOT EXISTS "unit" "ContractUnit" NOT NULL DEFAULT 'SHIFTS';
UPDATE "ShiftAdjustment" a SET "unit" = 'HOURS'
FROM "Assignment" s JOIN "Role" r ON r.id = s."roleId"
WHERE s."participantId" = a."participantId" AND s."intervalId" = a."intervalId" AND r."contractUnit" = 'HOURS';
