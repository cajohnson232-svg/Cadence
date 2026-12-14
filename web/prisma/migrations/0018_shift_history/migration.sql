-- 14 Dec 2026: the history of who held each shift of a published schedule
CREATE TABLE "ShiftChange" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "rowId" TEXT,
    "dutyDate" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "backup" BOOLEAN NOT NULL DEFAULT false,
    "fromParticipantId" TEXT,
    "toParticipantId" TEXT,
    "how" TEXT NOT NULL,
    "note" TEXT,
    "byUserId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShiftChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ShiftChange_scheduleId_dutyDate_idx" ON "ShiftChange"("scheduleId", "dutyDate");
CREATE INDEX "ShiftChange_rowId_idx" ON "ShiftChange"("rowId");
ALTER TABLE "ShiftChange" ADD CONSTRAINT "ShiftChange_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShiftChange" ADD CONSTRAINT "ShiftChange_byUserId_fkey" FOREIGN KEY ("byUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- schedules already published: who holds each shift now, as of when it was published (history starts here)
INSERT INTO "ShiftChange" ("id", "programId", "scheduleId", "rowId", "dutyDate", "name", "startsAt", "endsAt", "backup", "toParticipantId", "how", "note", "at")
SELECT 'sc_' || ss."id", i."programId", s."id", ss."id", ss."dutyDate", ss."name", ss."startsAt", ss."endsAt", ss."backup", ss."participantId",
       'published', 'Who held it when this history began (14 Dec 2026)', COALESCE(s."publishedAt", s."createdAt")
FROM "ScheduledShift" ss JOIN "Schedule" s ON s."id" = ss."scheduleId" JOIN "Interval" i ON i."id" = s."intervalId"
WHERE s."status" = 'PUBLISHED';
