-- 7 Dec 2026: demo requests from the public landing page. Listed in the company console, where Cadence staff mark them
-- handled. Nothing here belongs to a system or group.
CREATE TABLE "DemoRequest" (
  "id" TEXT NOT NULL,
  CONSTRAINT "DemoRequest_pkey" PRIMARY KEY ("id"),
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "organization" TEXT NOT NULL,
  "peopleCount" INTEGER,
  "plan" TEXT,
  "message" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "handledAt" TIMESTAMP(3)
);
CREATE INDEX "DemoRequest_createdAt_idx" ON "DemoRequest" ("createdAt");
CREATE INDEX "DemoRequest_email_createdAt_idx" ON "DemoRequest" ("email", "createdAt");
