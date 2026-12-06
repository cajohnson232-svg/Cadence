-- 6 Dec 2026: Cadence > System > Group.
--   A system is a customer (a residency, a health system, a staffing company). It owns the institutions its groups work
--   at and has its own administrators. A group (the Program table, shown in the app as "group") makes schedules.
--   Every program that exists today becomes the only group of a new system with the same name and short code, and its
--   institutions move to that system, so nothing changes for anyone using the site.
-- Also: company administrators (Cadence staff), temporary passwords, notifications, and a log of support work.

-- ── Systems ──────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE "System" (
  "id" TEXT NOT NULL,
  CONSTRAINT "System_pkey" PRIMARY KEY ("id"),
  "name" TEXT NOT NULL,
  "shortCode" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "System_shortCode_key" ON "System" ("shortCode");

CREATE TABLE "SystemAdmin" (
  "id" TEXT NOT NULL,
  CONSTRAINT "SystemAdmin_pkey" PRIMARY KEY ("id"),
  "systemId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SystemAdmin_systemId_userId_key" ON "SystemAdmin" ("systemId", "userId");
ALTER TABLE "SystemAdmin" ADD CONSTRAINT "SystemAdmin_systemId_fkey" FOREIGN KEY ("systemId") REFERENCES "System" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SystemAdmin" ADD CONSTRAINT "SystemAdmin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- every program today becomes the one group of its own system
INSERT INTO "System" ("id", "name", "shortCode", "createdAt", "archivedAt")
  SELECT 'sys_' || "id", "name", "shortCode", "createdAt", "archivedAt" FROM "Program";
ALTER TABLE "Program" ADD COLUMN "systemId" TEXT;
UPDATE "Program" SET "systemId" = 'sys_' || "id";
ALTER TABLE "Program" ALTER COLUMN "systemId" SET NOT NULL;
ALTER TABLE "Program" ADD CONSTRAINT "Program_systemId_fkey" FOREIGN KEY ("systemId") REFERENCES "System" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Program_systemId_idx" ON "Program" ("systemId");

-- institutions move from the program to its system
ALTER TABLE "Institution" ADD COLUMN "systemId" TEXT;
UPDATE "Institution" i SET "systemId" = p."systemId" FROM "Program" p WHERE p."id" = i."programId";
ALTER TABLE "Institution" ALTER COLUMN "systemId" SET NOT NULL;
ALTER TABLE "Institution" DROP CONSTRAINT "Institution_programId_fkey";
DROP INDEX "Institution_programId_shortCode_key";
ALTER TABLE "Institution" DROP COLUMN "programId";
CREATE UNIQUE INDEX "Institution_systemId_shortCode_key" ON "Institution" ("systemId", "shortCode");
ALTER TABLE "Institution" ADD CONSTRAINT "Institution_systemId_fkey" FOREIGN KEY ("systemId") REFERENCES "System" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Accounts ─────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "User" ADD COLUMN "companyAdmin" BOOLEAN NOT NULL DEFAULT false,
                   ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
                   ADD COLUMN "tempPasswordExpiresAt" TIMESTAMP(3),
                   ADD COLUMN "emailNotifications" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "AuditLog" ADD COLUMN "support" BOOLEAN NOT NULL DEFAULT false;

-- ── Notifications ────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE "Notification" (
  "id" TEXT NOT NULL,
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id"),
  "userId" TEXT NOT NULL,
  "programId" TEXT,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "link" TEXT,
  "readAt" TIMESTAMP(3),
  "emailStatus" TEXT NOT NULL DEFAULT 'NONE',
  "emailError" TEXT,
  "emailedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification" ("userId", "readAt");
CREATE INDEX "Notification_emailStatus_idx" ON "Notification" ("emailStatus");

-- ── Support log ──────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE "SupportLog" (
  "id" TEXT NOT NULL,
  CONSTRAINT "SupportLog_pkey" PRIMARY KEY ("id"),
  "userId" TEXT NOT NULL,
  "programId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "detail" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "SupportLog" ADD CONSTRAINT "SupportLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupportLog" ADD CONSTRAINT "SupportLog_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "SupportLog_programId_createdAt_idx" ON "SupportLog" ("programId", "createdAt");
