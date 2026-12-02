-- Site restructure, Stage 2 (December 2, 2026). Only adds: innovation
-- statements and national links on draft course rows, early advice on DAP
-- observations, and officers' section marks while departments draft.
-- Nothing existing changes. Safe to run again.
ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "innovationTypes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "innovationStatement" TEXT;
ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "nationalCode" TEXT;
ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "nationalLinkConfirmedAt" TIMESTAMP(3);
ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "nationalLinkConfirmedById" TEXT;
ALTER TABLE "dap_observations" ADD COLUMN IF NOT EXISTS "sharedWithHead" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS "vetting_marks" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "note" TEXT,
  "textHash" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "vetting_marks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vetting_marks_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "vetting_marks_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "vetting_marks_submissionId_section_key" ON "vetting_marks"("submissionId", "section");
