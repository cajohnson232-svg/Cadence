-- 16 Dec 2026: a person's role is chosen per interval, on their interval assignment, and no longer on their profile.
--   Assignment.roleId      the role for that interval (every existing assignment takes the person's role as it was)
--   Participant.roleId     kept, nullable and no longer read or written (nothing is deleted)
--   RoleInstitution        a role's institutions and its default share of shifts at each (one = "institution defined
--                          by role"; none = any institution, as before). Assignments start from it and may change the
--                          split only among the role's institutions.
--   Interval.archivedAt    an archived interval is left off the admin's Intervals list; its schedules stay everywhere else
ALTER TABLE "Assignment" ADD COLUMN IF NOT EXISTS "roleId" TEXT;
UPDATE "Assignment" a SET "roleId" = p."roleId" FROM "Participant" p WHERE p.id = a."participantId" AND a."roleId" IS NULL;
ALTER TABLE "Assignment" ALTER COLUMN "roleId" SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Assignment_roleId_fkey') THEN
    ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "Assignment_roleId_idx" ON "Assignment"("roleId");
ALTER TABLE "Participant" ALTER COLUMN "roleId" DROP NOT NULL;

CREATE TABLE IF NOT EXISTS "RoleInstitution" (
  "roleId"        TEXT NOT NULL,
  "institutionId" TEXT NOT NULL,
  "sharePercent"  INTEGER,
  CONSTRAINT "RoleInstitution_pkey" PRIMARY KEY ("roleId", "institutionId"),
  CONSTRAINT "RoleInstitution_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "RoleInstitution_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoleInstitution_share_check" CHECK ("sharePercent" IS NULL OR ("sharePercent" >= 0 AND "sharePercent" <= 100))
);

ALTER TABLE "Interval" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
