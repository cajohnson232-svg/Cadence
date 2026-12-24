-- 24 Dec 2026, at Cade's request: an academic day's "who attends" can be roles (as before) or chosen participants.
-- Existing academic days keep attending by role (the default), so nothing changes for them.
CREATE TYPE "AcademicAttendance" AS ENUM ('ROLES', 'PARTICIPANTS');

ALTER TABLE "AcademicDay" ADD COLUMN "attendBy" "AcademicAttendance" NOT NULL DEFAULT 'ROLES';

CREATE TABLE "AcademicDayParticipant" (
  "academicDayId" TEXT NOT NULL,
  "participantId" TEXT NOT NULL,
  CONSTRAINT "AcademicDayParticipant_pkey" PRIMARY KEY ("academicDayId", "participantId")
);
ALTER TABLE "AcademicDayParticipant" ADD CONSTRAINT "AcademicDayParticipant_academicDayId_fkey" FOREIGN KEY ("academicDayId") REFERENCES "AcademicDay" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AcademicDayParticipant" ADD CONSTRAINT "AcademicDayParticipant_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
