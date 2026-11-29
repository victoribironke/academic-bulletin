-- Release R4 (DAP Vetting): tasks N1, N2 and N3. Only adds nullable columns
-- and new tables; nothing existing changes. Safe to run again.

-- N1: the DAP officer vetting each programme.
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "vettingOfficerId" TEXT;
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "vettingAssignedAt" TIMESTAMP(3);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'submissions_vettingOfficerId_fkey') THEN
    ALTER TABLE "submissions" ADD CONSTRAINT "submissions_vettingOfficerId_fkey"
      FOREIGN KEY ("vettingOfficerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- N1: the checks and checklist kept with each DAP decision.
ALTER TABLE "phase_transitions" ADD COLUMN IF NOT EXISTS "checkReport" JSONB;

-- N2: revision items fixed by the department, then verified or reopened.
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3);
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "verifiedById" TEXT;
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "reviewNote" TEXT;

-- N1: DAP's vetting checklist for each programme.
CREATE TABLE IF NOT EXISTS "vetting_reviews" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "checklist" JSONB NOT NULL,
  "notes" TEXT,
  "updatedById" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "vetting_reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vetting_reviews_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "vetting_reviews_submissionId_key" ON "vetting_reviews"("submissionId");

-- N3: the text as it stood when a programme was sent back.
CREATE TABLE IF NOT EXISTS "submission_snapshots" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "transitionId" TEXT,
  "kind" TEXT NOT NULL,
  "content" JSONB NOT NULL,
  "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "submission_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "submission_snapshots_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "submission_snapshots_submissionId_takenAt_idx" ON "submission_snapshots"("submissionId", "takenAt");
