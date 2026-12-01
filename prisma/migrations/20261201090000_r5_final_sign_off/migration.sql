-- Release R5: the final sign-off of each programme's text by its Head of
-- Department and Dean (Phase 5). Only adds a table; nothing existing changes.
-- Safe to run again.
CREATE TABLE IF NOT EXISTS "programme_sign_offs" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "userId" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "note" TEXT,
  "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "programme_sign_offs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "programme_sign_offs_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "programme_sign_offs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "programme_sign_offs_submissionId_role_signedAt_idx" ON "programme_sign_offs"("submissionId", "role", "signedAt");
