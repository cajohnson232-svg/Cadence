-- 19 Dec 2026: periodic participants. Someone around for a month or less, sporadically, or on recurring infrequent days:
-- their availability is kept by date (ranges with a minimum and maximum number of shifts each; recurring days with a
-- minimum and maximum per interval), with optional institutions and shifts, and shifts on / off by date. They are put
-- on each interval their availability falls in automatically, with the group's "Periodic Participant" role, which every
-- group now has (made here for the groups that exist; the app makes it for new ones).
ALTER TABLE "Participant" ADD COLUMN IF NOT EXISTS "periodic" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "periodicInstitutionIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "periodicShiftIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Role" ADD COLUMN IF NOT EXISTS "periodic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Assignment" ADD COLUMN IF NOT EXISTS "periodic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShiftOnOff" ADD COLUMN IF NOT EXISTS "periodic" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "PeriodicAvailability" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "participantId" TEXT NOT NULL REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind" TEXT NOT NULL,
  "startDate" DATE, "endDate" DATE,
  "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "nth" INTEGER,
  "minShifts" INTEGER NOT NULL DEFAULT 0, "maxShifts" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "PeriodicAvailability_participantId_idx" ON "PeriodicAvailability"("participantId");

CREATE TABLE IF NOT EXISTS "PeriodicShiftOnOff" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "participantId" TEXT NOT NULL REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "date" DATE NOT NULL,
  "shiftId" TEXT NOT NULL REFERENCES "Shift"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "works" BOOLEAN NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "PeriodicShiftOnOff_participantId_date_shiftId_key" ON "PeriodicShiftOnOff"("participantId", "date", "shiftId");

-- every group's "Periodic Participant" role: counts in shifts (the numbers come from each person's availability), level 0,
-- open to every shift (narrowed per person). A group that already has a role by that name has it marked instead.
UPDATE "Role" SET "periodic" = true WHERE "name" = 'Periodic Participant';
INSERT INTO "Role" ("id", "programId", "name", "level", "contractUnit", "defaultMinShifts", "defaultMaxShifts", "active", "periodic")
SELECT 'periodic_' || p."id", p."id", 'Periodic Participant', 0, 'SHIFTS', 0, 0, true, true
FROM "Program" p
WHERE NOT EXISTS (SELECT 1 FROM "Role" r WHERE r."programId" = p."id" AND r."periodic")
ON CONFLICT DO NOTHING;
