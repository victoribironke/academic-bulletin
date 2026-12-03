-- DAP, December 3, 2026: data integrity and specialisations.
--
-- 1. Heads and Deans: an appointment column (Substantive or Acting) on the
--    department and the school; titles held to the list Mr., Mrs., Miss,
--    Dr., Prof., Engr.; each record's photo taken from the last draft that
--    kept its own copy, where the record has none.
-- 2. Specialisations inside a programme, and each course's specialisation,
--    tied to a specialisation of the same draft.
-- 3. One Staff Directory entry per person in a department, and one active
--    Head per department and Dean per school, held by the database where the
--    data already meets the rule. Where it doesn't (DAP's simulation has a
--    second Head in four departments; some departments list a person twice)
--    nothing is changed or deleted: a notice says so, and running this again
--    once they are resolved adds the rule.
--
-- Adds only; nothing existing is removed. Safe to run more than once.

-- 1. Heads and Deans ---------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE "AppointmentCapacity" AS ENUM ('SUBSTANTIVE', 'ACTING');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'schools' AND column_name = 'deanCapacity') THEN
    ALTER TABLE "schools" ADD COLUMN "deanCapacity" "AppointmentCapacity" NOT NULL DEFAULT 'SUBSTANTIVE';
    -- The roster marks acting Deans; their schools start as Acting.
    UPDATE "schools" sc SET "deanCapacity" = 'ACTING'
    WHERE EXISTS (SELECT 1 FROM "users" u WHERE u."schoolId" = sc."id" AND u."role" = 'DEAN' AND u."isActing");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'departments' AND column_name = 'hodCapacity') THEN
    ALTER TABLE "departments" ADD COLUMN "hodCapacity" "AppointmentCapacity" NOT NULL DEFAULT 'SUBSTANTIVE';
    UPDATE "departments" d SET "hodCapacity" = 'ACTING'
    WHERE EXISTS (SELECT 1 FROM "users" u WHERE u."departmentId" = d."id" AND u."role" = 'HOD' AND u."isActing");
  END IF;
END $$;

-- Titles as the list spells them ("prof" and "Prof" read as "Prof.").
UPDATE "schools" SET "deanTitle" = CASE regexp_replace(lower(btrim("deanTitle")), '\.$', '')
    WHEN 'mr' THEN 'Mr.' WHEN 'mrs' THEN 'Mrs.' WHEN 'miss' THEN 'Miss' WHEN 'dr' THEN 'Dr.'
    WHEN 'prof' THEN 'Prof.' WHEN 'engr' THEN 'Engr.' WHEN '' THEN NULL ELSE "deanTitle" END
WHERE "deanTitle" IS NOT NULL;
UPDATE "departments" SET "hodTitle" = CASE regexp_replace(lower(btrim("hodTitle")), '\.$', '')
    WHEN 'mr' THEN 'Mr.' WHEN 'mrs' THEN 'Mrs.' WHEN 'miss' THEN 'Miss' WHEN 'dr' THEN 'Dr.'
    WHEN 'prof' THEN 'Prof.' WHEN 'engr' THEN 'Engr.' WHEN '' THEN NULL ELSE "hodTitle" END
WHERE "hodTitle" IS NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schools_deanTitle_list') THEN
    IF EXISTS (SELECT 1 FROM "schools" WHERE "deanTitle" IS NOT NULL AND "deanTitle" NOT IN ('Mr.', 'Mrs.', 'Miss', 'Dr.', 'Prof.', 'Engr.')) THEN
      RAISE NOTICE 'A Dean''s title is off the list; the title check was not added.';
    ELSE
      ALTER TABLE "schools" ADD CONSTRAINT "schools_deanTitle_list" CHECK ("deanTitle" IS NULL OR "deanTitle" IN ('Mr.', 'Mrs.', 'Miss', 'Dr.', 'Prof.', 'Engr.'));
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'departments_hodTitle_list') THEN
    IF EXISTS (SELECT 1 FROM "departments" WHERE "hodTitle" IS NOT NULL AND "hodTitle" NOT IN ('Mr.', 'Mrs.', 'Miss', 'Dr.', 'Prof.', 'Engr.')) THEN
      RAISE NOTICE 'A Head''s title is off the list; the title check was not added.';
    ELSE
      ALTER TABLE "departments" ADD CONSTRAINT "departments_hodTitle_list" CHECK ("hodTitle" IS NULL OR "hodTitle" IN ('Mr.', 'Mrs.', 'Miss', 'Dr.', 'Prof.', 'Engr.'));
    END IF;
  END IF;
END $$;

-- The record is the only source of the photos: one with none takes the
-- last photo a draft there kept of its own.
UPDATE "departments" d SET "hodImageUrl" = latest.url
FROM (
  SELECT DISTINCT ON (p."departmentId") p."departmentId" AS department_id, sc."programmeInfo"->>'hodImageUrl' AS url
  FROM "submission_contents" sc
  JOIN "submissions" s ON s."id" = sc."submissionId"
  JOIN "programmes" p ON p."id" = s."programmeId"
  WHERE coalesce(sc."programmeInfo"->>'hodImageUrl', '') <> ''
  ORDER BY p."departmentId", sc."updatedAt" DESC
) latest
WHERE d."id" = latest.department_id AND coalesce(d."hodImageUrl", '') = '';

UPDATE "schools" sch SET "deanImageUrl" = latest.url
FROM (
  SELECT DISTINCT ON (dep."schoolId") dep."schoolId" AS school_id, sc."programmeInfo"->>'deanImageUrl' AS url
  FROM "submission_contents" sc
  JOIN "submissions" s ON s."id" = sc."submissionId"
  JOIN "programmes" p ON p."id" = s."programmeId"
  JOIN "departments" dep ON dep."id" = p."departmentId"
  WHERE coalesce(sc."programmeInfo"->>'deanImageUrl', '') <> ''
  ORDER BY dep."schoolId", sc."updatedAt" DESC
) latest
WHERE sch."id" = latest.school_id AND coalesce(sch."deanImageUrl", '') = '';

-- 2. Specialisations -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS "specialisations" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "specialisations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "specialisations_submissionId_name_key" ON "specialisations"("submissionId", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "specialisations_id_submissionId_key" ON "specialisations"("id", "submissionId");
-- "Haematology" and "haematology" are one specialisation.
CREATE UNIQUE INDEX IF NOT EXISTS "specialisations_submission_name_ci" ON "specialisations"("submissionId", lower("name"));

ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "specialisationId" TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'specialisations_submissionId_fkey') THEN
    ALTER TABLE "specialisations" ADD CONSTRAINT "specialisations_submissionId_fkey"
      FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  -- A course's specialisation is one of its own draft's.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'courses_specialisationId_submissionId_fkey') THEN
    ALTER TABLE "courses" ADD CONSTRAINT "courses_specialisationId_submissionId_fkey"
      FOREIGN KEY ("specialisationId", "submissionId") REFERENCES "specialisations"("id", "submissionId") ON DELETE NO ACTION ON UPDATE CASCADE;
  END IF;
END $$;

-- 3. One entry per person, one holder per office -------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'staff_department_email_key') THEN
    IF EXISTS (
      SELECT 1 FROM "staff" WHERE coalesce(btrim("email"), '') <> ''
      GROUP BY "departmentId", lower(btrim("email")) HAVING count(*) > 1
    ) THEN
      RAISE NOTICE 'Some departments list two staff with one email; the email rule was not added.';
    ELSE
      CREATE UNIQUE INDEX "staff_department_email_key" ON "staff"("departmentId", lower(btrim("email"))) WHERE coalesce(btrim("email"), '') <> '';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'staff_department_name_key') THEN
    IF EXISTS (
      SELECT 1 FROM "staff"
      GROUP BY "departmentId",
        regexp_replace(lower(btrim("surname")), '\s+', ' ', 'g'),
        regexp_replace(lower(btrim("firstName")), '\s+', ' ', 'g'),
        regexp_replace(lower(btrim(coalesce("middleName", ''))), '\s+', ' ', 'g')
      HAVING count(*) > 1
    ) THEN
      RAISE NOTICE 'Some departments list one person twice; the name rule was not added.';
    ELSE
      CREATE UNIQUE INDEX "staff_department_name_key" ON "staff"(
        "departmentId",
        regexp_replace(lower(btrim("surname")), '\s+', ' ', 'g'),
        regexp_replace(lower(btrim("firstName")), '\s+', ' ', 'g'),
        regexp_replace(lower(btrim(coalesce("middleName", ''))), '\s+', ' ', 'g')
      );
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'users_one_active_hod') THEN
    IF EXISTS (SELECT 1 FROM "users" WHERE "role" = 'HOD' AND "isActive" AND "departmentId" IS NOT NULL GROUP BY "departmentId" HAVING count(*) > 1) THEN
      RAISE NOTICE 'Some departments have two active Heads; the one-Head rule was not added.';
    ELSE
      CREATE UNIQUE INDEX "users_one_active_hod" ON "users"("departmentId") WHERE "role" = 'HOD' AND "isActive";
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'users_one_active_dean') THEN
    IF EXISTS (SELECT 1 FROM "users" WHERE "role" = 'DEAN' AND "isActive" AND "schoolId" IS NOT NULL GROUP BY "schoolId" HAVING count(*) > 1) THEN
      RAISE NOTICE 'Some schools have two active Deans; the one-Dean rule was not added.';
    ELSE
      CREATE UNIQUE INDEX "users_one_active_dean" ON "users"("schoolId") WHERE "role" = 'DEAN' AND "isActive";
    END IF;
  END IF;
END $$;

-- Check: SELECT column_name FROM information_schema.columns WHERE table_name IN ('schools','departments','courses') AND column_name IN ('deanCapacity','hodCapacity','specialisationId');
--        SELECT indexname FROM pg_indexes WHERE indexname IN ('staff_department_email_key','staff_department_name_key','users_one_active_hod','users_one_active_dean');
