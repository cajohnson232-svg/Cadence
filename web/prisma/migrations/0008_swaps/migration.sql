-- 2 Dec 2026: swaps on a published schedule. A resident (or a chief for them) sends the swap they want; a chief or
-- administrator applies it after the rules are checked again, or declines it.
CREATE TYPE "SwapStatus" AS ENUM ('REQUESTED', 'APPLIED', 'DECLINED', 'CANCELLED');
CREATE TABLE "SwapRequest" (
  "id" TEXT NOT NULL,
  CONSTRAINT "SwapRequest_pkey" PRIMARY KEY ("id"),
  "programId" TEXT NOT NULL,
  "scheduleId" TEXT NOT NULL,
  "participantId" TEXT NOT NULL,
  "target" JSONB NOT NULL,
  "chosen" JSONB,
  "note" TEXT,
  "status" "SwapStatus" NOT NULL DEFAULT 'REQUESTED',
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedById" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionNote" TEXT
);
ALTER TABLE "SwapRequest" ADD CONSTRAINT "SwapRequest_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SwapRequest" ADD CONSTRAINT "SwapRequest_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SwapRequest" ADD CONSTRAINT "SwapRequest_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SwapRequest" ADD CONSTRAINT "SwapRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SwapRequest" ADD CONSTRAINT "SwapRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "SwapRequest_programId_status_idx" ON "SwapRequest" ("programId", "status");
CREATE INDEX "SwapRequest_participantId_idx" ON "SwapRequest" ("participantId");
