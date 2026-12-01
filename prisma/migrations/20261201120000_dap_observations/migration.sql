-- DAP officers' private notes and observations on programmes while they are
-- drafted (December 1, 2026). Only adds a table; nothing existing changes.
-- Safe to run again.
CREATE TABLE IF NOT EXISTS "dap_observations" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "section" TEXT,
  "phase" INTEGER NOT NULL,
  "note" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "settledAt" TIMESTAMP(3),
  "settledById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "dap_observations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dap_observations_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "dap_observations_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "dap_observations_submissionId_createdAt_idx" ON "dap_observations"("submissionId", "createdAt");
