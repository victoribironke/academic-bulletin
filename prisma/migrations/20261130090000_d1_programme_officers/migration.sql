-- D1: the DAP officer in charge of each programme ("Bulletin and programme
-- support"). Adds one nullable column, its index and its link to users;
-- changes nothing that exists. Safe to run again.

ALTER TABLE "programmes" ADD COLUMN IF NOT EXISTS "dapOfficerId" TEXT;

CREATE INDEX IF NOT EXISTS "programmes_dapOfficerId_idx" ON "programmes"("dapOfficerId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'programmes_dapOfficerId_fkey') THEN
    ALTER TABLE "programmes" ADD CONSTRAINT "programmes_dapOfficerId_fkey" FOREIGN KEY ("dapOfficerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
