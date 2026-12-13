-- 12 Dec 2026: graduation year on participants (for the Equity Dashboard); swaps accepted by everyone in them

ALTER TABLE "Participant" ADD COLUMN "graduationYear" INTEGER;

ALTER TABLE "SwapRequest" ADD COLUMN "targets" JSONB;
ALTER TABLE "SwapRequest" ADD COLUMN "breaches" JSONB;
ALTER TABLE "SwapRequest" ADD COLUMN "approvedById" TEXT;
ALTER TABLE "SwapRequest" ADD COLUMN "approvedAt" TIMESTAMP(3);

CREATE TYPE "SwapDecision" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

CREATE TABLE "SwapParty" (
    "id" TEXT NOT NULL,
    "swapRequestId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "decision" "SwapDecision" NOT NULL DEFAULT 'PENDING',
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    CONSTRAINT "SwapParty_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SwapParty_swapRequestId_participantId_key" ON "SwapParty"("swapRequestId", "participantId");
CREATE INDEX "SwapParty_participantId_decision_idx" ON "SwapParty"("participantId", "decision");

ALTER TABLE "SwapParty" ADD CONSTRAINT "SwapParty_swapRequestId_fkey" FOREIGN KEY ("swapRequestId") REFERENCES "SwapRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SwapParty" ADD CONSTRAINT "SwapParty_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
