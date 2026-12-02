/**
 * DAP, December 2, 2026: in a programme that runs SIWES, the General
 * Education courses that sat in the SIWES semester move to the first semester
 * of the same level, and that semester's Citizenship Orientation is dropped.
 * The block's rows are locked for the Head, so the app moves them itself:
 * after any change to the course structure, when the General Education block
 * is loaded, and once for every existing draft (scripts/place-siwes-semester.ts).
 * Running it again changes nothing.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { isCitizenshipOrientation, isGeneralEducationCode, siwesLevelFor } from "@/lib/courses/general-education";

type Db = PrismaClient | Prisma.TransactionClient;

export type SiwesPlacement = { moved: string[]; dropped: string[] };

export async function placeGeneralEducationAroundSiwes(db: Db, submissionId: string): Promise<SiwesPlacement> {
  const draft = await db.submission.findUnique({
    where: { id: submissionId },
    select: {
      offersSiwes: true,
      programme: { select: { duration: true } },
      // In a fixed order, so the courses it reports moved and dropped always read the same way.
      courses: {
        select: { id: true, code: true, title: true, level: true, semester: true },
        orderBy: [{ level: "asc" }, { semester: "asc" }, { code: "asc" }],
      },
    },
  });
  const none = { moved: [], dropped: [] };
  if (!draft) return none;
  const siwesLevel = siwesLevelFor(draft.programme.duration, draft.courses, draft.offersSiwes);
  if (siwesLevel === null) return none;
  const inSiwesSemester = draft.courses.filter(
    (course) => isGeneralEducationCode(course.code) && course.level === siwesLevel && course.semester === 2,
  );
  if (inSiwesSemester.length === 0) return none;
  const dropped = inSiwesSemester.filter((course) => isCitizenshipOrientation(course.title));
  const moved = inSiwesSemester.filter((course) => !isCitizenshipOrientation(course.title));
  if (moved.length) await db.course.updateMany({ where: { id: { in: moved.map((course) => course.id) } }, data: { semester: 1 } });
  if (dropped.length) await db.course.deleteMany({ where: { id: { in: dropped.map((course) => course.id) } } });
  return { moved: moved.map((course) => course.code), dropped: dropped.map((course) => course.code) };
}
