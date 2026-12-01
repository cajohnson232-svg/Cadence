-- 1 Dec 2026: a rule can apply to several institutions, roles or participants (RuleTarget); rules are drafted and then
-- published (only published rules reach the engine); "needs review" can be cleared, recording who did it; and
-- conversations with Claude about a rule or a schedule are kept (AiMessage).

CREATE TYPE "RuleStatus" AS ENUM ('DRAFT', 'PUBLISHED');
ALTER TABLE "Rule"
  ADD COLUMN "status" "RuleStatus" NOT NULL DEFAULT 'PUBLISHED',      -- every existing rule was in force: it stays so
  ADD COLUMN "publishedAt" TIMESTAMP(3),
  ADD COLUMN "publishedById" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedById" TEXT;
UPDATE "Rule" SET "publishedAt" = "createdAt";
UPDATE "Rule" SET "status" = 'DRAFT', "publishedAt" = NULL WHERE "needsReview";   -- never used by the engine: publish after review
ALTER TABLE "Rule" ALTER COLUMN "status" SET DEFAULT 'DRAFT';
ALTER TABLE "Rule" ADD CONSTRAINT "Rule_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Rule" ADD CONSTRAINT "Rule_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "RuleTarget" (
  "id" TEXT NOT NULL,
  CONSTRAINT "RuleTarget_pkey" PRIMARY KEY ("id"),
  "ruleId" TEXT NOT NULL,
  "institutionId" TEXT,
  "roleId" TEXT,
  "participantId" TEXT,
  CONSTRAINT "RuleTarget_one" CHECK (num_nonnulls("institutionId", "roleId", "participantId") = 1)
);
ALTER TABLE "RuleTarget" ADD CONSTRAINT "RuleTarget_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "Rule" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- a role, person or institution a rule still names cannot be deleted (it is archived instead, as everywhere else)
ALTER TABLE "RuleTarget" ADD CONSTRAINT "RuleTarget_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RuleTarget" ADD CONSTRAINT "RuleTarget_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RuleTarget" ADD CONSTRAINT "RuleTarget_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "RuleTarget_ruleId_idx" ON "RuleTarget" ("ruleId");
CREATE UNIQUE INDEX "RuleTarget_unique" ON "RuleTarget" ("ruleId", COALESCE("institutionId", ''), COALESCE("roleId", ''), COALESCE("participantId", ''));

INSERT INTO "RuleTarget" ("id", "ruleId", "institutionId", "roleId", "participantId")
SELECT 'rt_' || "id", "id", "institutionId", "roleId", "participantId" FROM "Rule"
 WHERE "scope" <> 'PROGRAM' AND num_nonnulls("institutionId", "roleId", "participantId") = 1;

ALTER TABLE "Rule" DROP CONSTRAINT "Rule_scope_target";
ALTER TABLE "Rule" DROP COLUMN "institutionId", DROP COLUMN "roleId", DROP COLUMN "participantId";

CREATE TABLE "AiMessage" (
  "id" TEXT NOT NULL,
  CONSTRAINT "AiMessage_pkey" PRIMARY KEY ("id"),
  "programId" TEXT NOT NULL,
  "ruleId" TEXT,
  "scheduleId" TEXT,
  "intervalId" TEXT,
  "role" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'chat',
  "content" TEXT NOT NULL,
  "data" JSONB,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiMessage_role" CHECK ("role" IN ('user', 'assistant'))
);
ALTER TABLE "AiMessage" ADD CONSTRAINT "AiMessage_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AiMessage" ADD CONSTRAINT "AiMessage_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "Rule" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiMessage" ADD CONSTRAINT "AiMessage_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiMessage" ADD CONSTRAINT "AiMessage_intervalId_fkey" FOREIGN KEY ("intervalId") REFERENCES "Interval" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AiMessage" ADD CONSTRAINT "AiMessage_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "AiMessage_programId_ruleId_idx" ON "AiMessage" ("programId", "ruleId");
CREATE INDEX "AiMessage_programId_intervalId_idx" ON "AiMessage" ("programId", "intervalId");
