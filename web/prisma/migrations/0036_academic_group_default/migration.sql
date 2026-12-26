-- 26 Dec 2026: academic days set to "by role" with no role ticked already meant everyone in the group; they are now
-- marked "Whole group" so it says so (who attends does not change). New enum values must be committed before use,
-- hence a migration of its own after 0035.
UPDATE "AcademicDay" SET "attendBy" = 'GROUP'
WHERE "attendBy" = 'ROLES' AND "participantId" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "AcademicDayRole" r WHERE r."academicDayId" = "AcademicDay"."id");

ALTER TABLE "AcademicDay" ALTER COLUMN "attendBy" SET DEFAULT 'GROUP';
