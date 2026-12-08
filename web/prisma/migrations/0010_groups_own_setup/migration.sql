-- 7 Dec 2026: every group has its own setup again, the chief access level goes, and a system administrator can be
-- limited to some of the system's groups.
--
-- 1. Institutions move from the system back to a group. Each institution goes to the group that uses it (its shifts,
--    special staffing days, assignments, rules, stored schedules); one no group uses goes to the system's first group.
--    An institution used by more than one group is copied (with its areas) for each further group, and that group's
--    rows are pointed at its own copy, so no group shares a hospital record with another.
-- 2. The CHIEF access level is removed: anyone who had it becomes a group administrator.
-- 3. SystemAdmin.allGroups and SystemAdminGroup: a system administrator for every group, or only for chosen ones.

-- ── 1. institutions belong to a group ────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Institution" ADD COLUMN "programId" TEXT;

CREATE TEMP TABLE inst_use ON COMMIT DROP AS
  SELECT DISTINCT iid, pid FROM (
    SELECT "institutionId" AS iid, "programId" AS pid FROM "Shift"
    UNION ALL SELECT "institutionId", "programId" FROM "SpecialStaffingDay"
    UNION ALL SELECT ai."institutionId", a."programId" FROM "AssignmentInstitution" ai JOIN "Assignment" a ON a."id" = ai."assignmentId"
    UNION ALL SELECT rt."institutionId", r."programId" FROM "RuleTarget" rt JOIN "Rule" r ON r."id" = rt."ruleId" WHERE rt."institutionId" IS NOT NULL
    UNION ALL SELECT ss."institutionId", iv."programId" FROM "ScheduledShift" ss JOIN "Schedule" sc ON sc."id" = ss."scheduleId" JOIN "Interval" iv ON iv."id" = sc."intervalId"
  ) u;

-- the first group (oldest) that uses it keeps the original; unused ones go to the system's oldest group
UPDATE "Institution" i SET "programId" = COALESCE(
  (SELECT u.pid FROM inst_use u JOIN "Program" p ON p."id" = u.pid WHERE u.iid = i."id" ORDER BY p."createdAt", p."id" LIMIT 1),
  (SELECT p."id" FROM "Program" p WHERE p."systemId" = i."systemId" ORDER BY p."createdAt", p."id" LIMIT 1));

DO $$
DECLARE
  u RECORD; a RECORD; newinst TEXT; newarea TEXT;
BEGIN
  FOR u IN SELECT iu.iid, iu.pid FROM inst_use iu JOIN "Institution" i ON i."id" = iu.iid WHERE i."programId" <> iu.pid LOOP
    newinst := 'inst_' || substr(md5(u.iid || '/' || u.pid), 1, 20);
    -- (the copy keeps the system's short code for now; it is unique per group once the system column goes)
    INSERT INTO "Institution" ("id", "programId", "systemId", "name", "shortCode", "timezone", "address", "active", "archivedAt")
      SELECT newinst, u.pid, "systemId", "name", "shortCode" || '~cadence-copy~' || substr(md5(u.pid), 1, 6), "timezone", "address", "active", "archivedAt" FROM "Institution" WHERE "id" = u.iid;
    FOR a IN SELECT * FROM "Area" WHERE "institutionId" = u.iid LOOP
      newarea := 'area_' || substr(md5(a."id" || '/' || u.pid), 1, 20);
      INSERT INTO "Area" ("id", "institutionId", "name", "shortCode") VALUES (newarea, newinst, a."name", a."shortCode");
      UPDATE "Shift" SET "areaId" = newarea WHERE "programId" = u.pid AND "areaId" = a."id";
      UPDATE "SpecialStaffingShift" x SET "areaId" = newarea FROM "SpecialStaffingDay" d
        WHERE d."id" = x."specialStaffingDayId" AND d."programId" = u.pid AND x."areaId" = a."id";
    END LOOP;
    UPDATE "Shift" SET "institutionId" = newinst WHERE "programId" = u.pid AND "institutionId" = u.iid;
    UPDATE "SpecialStaffingDay" SET "institutionId" = newinst WHERE "programId" = u.pid AND "institutionId" = u.iid;
    UPDATE "AssignmentInstitution" ai SET "institutionId" = newinst FROM "Assignment" x WHERE x."id" = ai."assignmentId" AND x."programId" = u.pid AND ai."institutionId" = u.iid;
    UPDATE "RuleTarget" rt SET "institutionId" = newinst FROM "Rule" r WHERE r."id" = rt."ruleId" AND r."programId" = u.pid AND rt."institutionId" = u.iid;
    UPDATE "ScheduledShift" ss SET "institutionId" = newinst FROM "Schedule" sc JOIN "Interval" iv ON iv."id" = sc."intervalId"
      WHERE sc."id" = ss."scheduleId" AND iv."programId" = u.pid AND ss."institutionId" = u.iid;
  END LOOP;
END $$;

DELETE FROM "Institution" WHERE "programId" IS NULL;      -- only possible for a system with no group at all
ALTER TABLE "Institution" ALTER COLUMN "programId" SET NOT NULL;
ALTER TABLE "Institution" DROP CONSTRAINT "Institution_systemId_fkey";
DROP INDEX "Institution_systemId_shortCode_key";
-- copies took a temporary short code (the old index was unique per system); give them back the original
UPDATE "Institution" SET "shortCode" = split_part("shortCode", '~cadence-copy~', 1) WHERE "shortCode" LIKE '%~cadence-copy~%';
ALTER TABLE "Institution" DROP COLUMN "systemId";
CREATE UNIQUE INDEX "Institution_programId_shortCode_key" ON "Institution" ("programId", "shortCode");
ALTER TABLE "Institution" ADD CONSTRAINT "Institution_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── 2. no chief access level ─────────────────────────────────────────────────────────────────────────────────────────
UPDATE "Membership" SET "access" = 'ADMIN' WHERE "access" = 'CHIEF';
ALTER TYPE "AccessLevel" RENAME TO "AccessLevel_old";
CREATE TYPE "AccessLevel" AS ENUM ('ADMIN', 'RESIDENT');
ALTER TABLE "Membership" ALTER COLUMN "access" TYPE "AccessLevel" USING ("access"::text::"AccessLevel");
DROP TYPE "AccessLevel_old";

-- ── 3. system administrators for some groups ─────────────────────────────────────────────────────────────────────────
ALTER TABLE "SystemAdmin" ADD COLUMN "allGroups" BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE "SystemAdminGroup" (
  "systemAdminId" TEXT NOT NULL,
  "programId" TEXT NOT NULL,
  CONSTRAINT "SystemAdminGroup_pkey" PRIMARY KEY ("systemAdminId", "programId")
);
ALTER TABLE "SystemAdminGroup" ADD CONSTRAINT "SystemAdminGroup_systemAdminId_fkey" FOREIGN KEY ("systemAdminId") REFERENCES "SystemAdmin" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SystemAdminGroup" ADD CONSTRAINT "SystemAdminGroup_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
