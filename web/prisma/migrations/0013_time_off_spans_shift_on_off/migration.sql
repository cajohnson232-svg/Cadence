-- 12 Dec 2026: required time off becomes one span (a start date and time to an end date and time), and a person can be
-- set to work, or not work, specific shifts on a given day.

-- Required time off as a span. Existing whole-day entries keep their day-based meaning (continuous = false). Existing
-- single-day time windows become spans with the same meaning; one that passes midnight ends the next day.
ALTER TABLE "TimeOff" ADD COLUMN "continuous" BOOLEAN NOT NULL DEFAULT false;
UPDATE "TimeOff" SET "continuous" = true,
       "endDate" = CASE WHEN "endMinute" <= "startMinute" THEN "endDate" + 1 ELSE "endDate" END
 WHERE "kind" = 'REQUIRED_OFF' AND "startMinute" IS NOT NULL AND "endMinute" IS NOT NULL AND "startDate" = "endDate";

-- Specific shifts on or off for one person on one day.
CREATE TABLE "ShiftOnOff" (
  "id" TEXT NOT NULL,
  CONSTRAINT "ShiftOnOff_pkey" PRIMARY KEY ("id"),
  "programId" TEXT NOT NULL,
  "participantId" TEXT NOT NULL,
  "intervalId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "shiftId" TEXT NOT NULL,
  "works" BOOLEAN NOT NULL,
  "reason" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShiftOnOff_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ShiftOnOff_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ShiftOnOff_intervalId_fkey" FOREIGN KEY ("intervalId") REFERENCES "Interval"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ShiftOnOff_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ShiftOnOff_participantId_date_shiftId_key" ON "ShiftOnOff" ("participantId", "date", "shiftId");
CREATE INDEX "ShiftOnOff_intervalId_idx" ON "ShiftOnOff" ("intervalId");
