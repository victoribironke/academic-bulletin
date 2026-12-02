-- Site restructure, Stage 3 (December 2, 2026): every send-back carries the
-- date it is due back (a Dean's return, DAP's request for revision, Senate's
-- referral, or the Super Administrator's late reopening), shown on the
-- programme's journey strip.
-- Adds one empty column; existing rows and the append-only guards are
-- untouched, and it is safe to run more than once.
ALTER TABLE "phase_transitions" ADD COLUMN IF NOT EXISTS "dueAt" DATE;
