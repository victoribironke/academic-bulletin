-- Release R5 (Publication): tasks N4 to N9, C7, D8 and D10. Adds two roles
-- (PRESS, REGISTRY) and the tables for the whole bulletin's Phases 6 to 10;
-- nothing existing changes. Safe to run again.

ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'PRESS';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'REGISTRY';
CREATE TABLE IF NOT EXISTS "bulletin_editions" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "phase" INTEGER NOT NULL DEFAULT 6,
    "senatePackVersionId" TEXT,
    "senatePackLockedAt" TIMESTAMP(3),
    "senatePackLockedById" TEXT,
    "registryReceivedAt" TIMESTAMP(3),
    "registryReceivedById" TEXT,
    "senateMeetingDate" DATE,
    "senateResolution" TEXT,
    "senateMinutesFileKey" TEXT,
    "senateRecordedAt" TIMESTAMP(3),
    "senateRecordedById" TEXT,
    "approvedMasterVersionId" TEXT,
    "replannedAt" TIMESTAMP(3),
    "replanShortBy" INTEGER,
    "finalProofSignedOffAt" TIMESTAMP(3),
    "finalProofSignedOffById" TEXT,
    "lockedAt" TIMESTAMP(3),
    "lockedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bulletin_editions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "edition_versions" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edition_versions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "edition_events" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "phase" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "details" JSONB,
    "actorId" TEXT,
    "actorRole" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edition_events_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "edition_changes" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "programme" TEXT,
    "location" TEXT,
    "description" TEXT NOT NULL,
    "before" TEXT,
    "after" TEXT,
    "status" TEXT NOT NULL,
    "response" TEXT,
    "proposedById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "appliedById" TEXT,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edition_changes_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "edition_files" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "round" INTEGER,
    "name" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "note" TEXT,
    "uploadedById" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edition_files_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "edition_comments" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "fileId" TEXT,
    "authorId" TEXT,
    "body" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edition_comments_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "edition_publications" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "publishedOn" DATE NOT NULL,
    "links" JSONB NOT NULL,
    "recipients" TEXT NOT NULL,
    "recordedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edition_publications_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "edition_print_runs" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "copies" INTEGER NOT NULL,
    "printedOn" DATE NOT NULL,
    "note" TEXT,
    "recordedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edition_print_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "bulletin_editions_cycleId_key" ON "bulletin_editions"("cycleId");
CREATE INDEX IF NOT EXISTS "edition_versions_editionId_createdAt_idx" ON "edition_versions"("editionId", "createdAt");
CREATE INDEX IF NOT EXISTS "edition_events_editionId_at_idx" ON "edition_events"("editionId", "at");
CREATE UNIQUE INDEX IF NOT EXISTS "edition_changes_editionId_kind_number_key" ON "edition_changes"("editionId", "kind", "number");
CREATE INDEX IF NOT EXISTS "edition_files_editionId_kind_idx" ON "edition_files"("editionId", "kind");
CREATE INDEX IF NOT EXISTS "edition_comments_editionId_createdAt_idx" ON "edition_comments"("editionId", "createdAt");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bulletin_editions_cycleId_fkey') THEN
    ALTER TABLE "bulletin_editions" ADD CONSTRAINT "bulletin_editions_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "review_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_versions_editionId_fkey') THEN
    ALTER TABLE "edition_versions" ADD CONSTRAINT "edition_versions_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "bulletin_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_events_editionId_fkey') THEN
    ALTER TABLE "edition_events" ADD CONSTRAINT "edition_events_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "bulletin_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_events_actorId_fkey') THEN
    ALTER TABLE "edition_events" ADD CONSTRAINT "edition_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_changes_editionId_fkey') THEN
    ALTER TABLE "edition_changes" ADD CONSTRAINT "edition_changes_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "bulletin_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_files_editionId_fkey') THEN
    ALTER TABLE "edition_files" ADD CONSTRAINT "edition_files_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "bulletin_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_comments_editionId_fkey') THEN
    ALTER TABLE "edition_comments" ADD CONSTRAINT "edition_comments_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "bulletin_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_comments_fileId_fkey') THEN
    ALTER TABLE "edition_comments" ADD CONSTRAINT "edition_comments_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "edition_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_publications_editionId_fkey') THEN
    ALTER TABLE "edition_publications" ADD CONSTRAINT "edition_publications_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "bulletin_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edition_print_runs_editionId_fkey') THEN
    ALTER TABLE "edition_print_runs" ADD CONSTRAINT "edition_print_runs_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "bulletin_editions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
