-- Release R3 (Oversight): tasks B12, D6, D7, F5, K7 and L2. Only adds a
-- comment type, nullable columns and new tables; nothing existing changes.
-- Safe to run again.

-- D7: the Dean's revision items are comments of type REVISION.
ALTER TYPE "CommentType" ADD VALUE IF NOT EXISTS 'REVISION';
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "field" TEXT;
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "dueAt" TIMESTAMP(3);
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "transitionId" TEXT;
CREATE INDEX IF NOT EXISTS "comments_submissionId_type_status_idx" ON "comments"("submissionId", "type", "status");

-- D7: DAP lets a Dean return a programme after DCP2.
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "lateReturnAllowedAt" TIMESTAMP(3);
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "lateReturnAllowedById" TEXT;
ALTER TABLE "submissions" ADD COLUMN IF NOT EXISTS "lateReturnReason" TEXT;

-- D6: the School Board meeting behind a Dean's approval.
ALTER TABLE "phase_transitions" ADD COLUMN IF NOT EXISTS "meetingDate" DATE;
ALTER TABLE "phase_transitions" ADD COLUMN IF NOT EXISTS "minutesFileKey" TEXT;

-- F5 (rule V9): whether a description fits its course title.
ALTER TABLE "course_descriptions" ADD COLUMN IF NOT EXISTS "titleFit" BOOLEAN;
ALTER TABLE "course_descriptions" ADD COLUMN IF NOT EXISTS "titleFitNote" TEXT;
ALTER TABLE "course_descriptions" ADD COLUMN IF NOT EXISTS "titleFitHash" TEXT;
ALTER TABLE "course_descriptions" ADD COLUMN IF NOT EXISTS "titleFitCheckedAt" TIMESTAMP(3);

-- B12: Registry sign-off, change requests and versions.
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "registrySignedOffAt" TIMESTAMP(3);
ALTER TABLE "review_cycles" ADD COLUMN IF NOT EXISTS "registrySignedOffById" TEXT;

CREATE TABLE IF NOT EXISTS "registry_change_requests" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "masterCourseId" TEXT,
  "changes" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "response" TEXT,
  "headsTold" INTEGER,
  "requestedById" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedById" TEXT,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "registry_change_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "registry_change_requests_masterCourseId_fkey" FOREIGN KEY ("masterCourseId") REFERENCES "master_courses"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "registry_change_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "registry_change_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "registry_change_requests_status_requestedAt_idx" ON "registry_change_requests"("status", "requestedAt");
CREATE INDEX IF NOT EXISTS "registry_change_requests_masterCourseId_idx" ON "registry_change_requests"("masterCourseId");

CREATE TABLE IF NOT EXISTS "master_course_versions" (
  "id" TEXT NOT NULL,
  "masterCourseId" TEXT NOT NULL,
  "cycleId" TEXT,
  "changeRequestId" TEXT,
  "before" JSONB,
  "after" JSONB NOT NULL,
  "changedById" TEXT,
  "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "master_course_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "master_course_versions_masterCourseId_fkey" FOREIGN KEY ("masterCourseId") REFERENCES "master_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "master_course_versions_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "master_course_versions_masterCourseId_changedAt_idx" ON "master_course_versions"("masterCourseId", "changedAt");
CREATE INDEX IF NOT EXISTS "master_course_versions_cycleId_idx" ON "master_course_versions"("cycleId");

-- K7: failed searches (no personal details) and DAP's synonyms.
CREATE TABLE IF NOT EXISTS "search_misses" (
  "id" TEXT NOT NULL,
  "query" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 1,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "handledAt" TIMESTAMP(3),
  CONSTRAINT "search_misses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "search_misses_query_key" ON "search_misses"("query");
CREATE INDEX IF NOT EXISTS "search_misses_handledAt_lastSeenAt_idx" ON "search_misses"("handledAt", "lastSeenAt");

CREATE TABLE IF NOT EXISTS "search_synonyms" (
  "id" TEXT NOT NULL,
  "words" TEXT[],
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "search_synonyms_pkey" PRIMARY KEY ("id")
);

-- L2: settings kept out of the code, and one weekly summary per week.
CREATE TABLE IF NOT EXISTS "app_settings" (
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "updatedById" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "weekly_summaries" (
  "id" TEXT NOT NULL,
  "weekOf" DATE NOT NULL,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "recipients" INTEGER NOT NULL,
  "sent" INTEGER NOT NULL,
  CONSTRAINT "weekly_summaries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "weekly_summaries_weekOf_key" ON "weekly_summaries"("weekOf");
