-- 19 Dec 2026: a participant asks to change their name, email or phone; a group administrator approves or denies it.
CREATE TABLE IF NOT EXISTS "ProfileRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "programId" TEXT NOT NULL REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "participantId" TEXT NOT NULL REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "firstName" TEXT, "lastName" TEXT, "email" TEXT, "phone" TEXT, "note" TEXT,
  "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
  "decidedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "decidedAt" TIMESTAMP(3), "decisionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ProfileRequest_programId_status_idx" ON "ProfileRequest"("programId", "status");
CREATE INDEX IF NOT EXISTS "ProfileRequest_participantId_idx" ON "ProfileRequest"("participantId");
