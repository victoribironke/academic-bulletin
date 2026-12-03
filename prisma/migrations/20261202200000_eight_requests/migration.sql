-- DAP's eight requests (December 2, 2026): the Head's SIWES answer, the
-- computing switch for the AI course, a school's college, a cycle declared
-- complete, the draft Academic Policy 2027-2031 with its comments, and
-- requests for official copies. Adds columns (empty, or false) and three
-- tables; nothing existing changes, and it is safe to run more than once.
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "offersSiwes" BOOLEAN;
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "offersSiwesAt" TIMESTAMP(3);
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "offersSiwesById" TEXT;
ALTER TABLE "programmes" ADD COLUMN IF NOT EXISTS "computing" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "collegeName" TEXT;
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "completedById" TEXT;

CREATE TABLE IF NOT EXISTS "policy_draft_revisions" (
  "id" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "note" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "policy_draft_revisions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "policy_draft_revisions_createdAt_idx" ON "policy_draft_revisions"("createdAt");

CREATE TABLE IF NOT EXISTS "policy_comments" (
  "id" TEXT NOT NULL,
  "sectionId" TEXT NOT NULL,
  "sectionTitle" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "origin" TEXT NOT NULL,
  "schoolId" TEXT,
  "departmentId" TEXT,
  "authorId" TEXT NOT NULL,
  "revisionId" TEXT,
  "reply" TEXT,
  "repliedById" TEXT,
  "repliedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "policy_comments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "policy_comments_sectionId_idx" ON "policy_comments"("sectionId");
CREATE INDEX IF NOT EXISTS "policy_comments_createdAt_idx" ON "policy_comments"("createdAt");

CREATE TABLE IF NOT EXISTS "official_copy_requests" (
  "id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "scopeName" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "requesterId" TEXT NOT NULL,
  "cycleId" TEXT NOT NULL,
  "decidedById" TEXT,
  "decidedAt" TIMESTAMP(3),
  "note" TEXT,
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "official_copy_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "official_copy_requests_requesterId_scope_idx" ON "official_copy_requests"("requesterId", "scope");
CREATE INDEX IF NOT EXISTS "official_copy_requests_status_idx" ON "official_copy_requests"("status");

-- Check afterwards (10 rows):
-- SELECT table_name, column_name FROM information_schema.columns
-- WHERE (table_name, column_name) IN (
--   ('submissions', 'offersSiwes'), ('programmes', 'computing'), ('schools', 'collegeName'),
--   ('review_cycles', 'completedAt'), ('policy_draft_revisions', 'content'), ('policy_comments', 'body'),
--   ('official_copy_requests', 'scope'), ('submissions', 'offersSiwesById'), ('review_cycles', 'completedById'),
--   ('submissions', 'offersSiwesAt')
-- ) ORDER BY table_name, column_name;
