-- Site restructure, Stage 3 (December 2, 2026): the new Academic Policy,
-- written with the Heads and Deans. Suggestions, each with its Dean's and
-- DAP's decision, and the date the Super Administrator approved the new
-- policy for Senate. Adds one table and two empty columns; nothing existing
-- changes, and it is safe to run more than once.
ALTER TABLE "policy_versions" ADD COLUMN IF NOT EXISTS "approvedForSenateAt" TIMESTAMP(3);
ALTER TABLE "policy_versions" ADD COLUMN IF NOT EXISTS "approvedById" TEXT;

CREATE TABLE IF NOT EXISTS "policy_suggestions" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "sectionId" TEXT,
  "sectionTitle" TEXT NOT NULL,
  "proposedText" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUGGESTED',
  "origin" TEXT NOT NULL,
  "schoolId" TEXT,
  "departmentId" TEXT,
  "authorId" TEXT NOT NULL,
  "deanNote" TEXT,
  "deanById" TEXT,
  "deanAt" TIMESTAMP(3),
  "endorsedText" TEXT,
  "dapNote" TEXT,
  "dapById" TEXT,
  "dapAt" TIMESTAMP(3),
  "acceptedText" TEXT,
  "mergedIntoId" TEXT,
  "touchesChecks" BOOLEAN NOT NULL DEFAULT false,
  "baseVersionId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "policy_suggestions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "policy_suggestions_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "policy_suggestions_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "policy_suggestions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "policy_suggestions_status_idx" ON "policy_suggestions"("status");
CREATE INDEX IF NOT EXISTS "policy_suggestions_schoolId_status_idx" ON "policy_suggestions"("schoolId", "status");
CREATE INDEX IF NOT EXISTS "policy_suggestions_sectionId_idx" ON "policy_suggestions"("sectionId");
