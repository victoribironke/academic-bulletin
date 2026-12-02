/**
 * The SIWES semester, kept for SIWES alone (DAP, December 2, 2026). When the
 * Head says at the start of drafting that the programme runs SIWES, the second
 * semester of its penultimate year (300 level for four years, 400 level for
 * five) takes the SIWES course and nothing else: saving any other course there
 * is refused. General Education rows are placed by the app itself and are not
 * the Head's to enter, so they pass (lib/courses/siwes-placement.ts moves them).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { isSiwesTitle, siwesPlaceLabel, siwesSemesterFor } from "@/lib/checks/national-share";
import { isGeneralEducationCode } from "@/lib/courses/general-education";

type Db = PrismaClient | Prisma.TransactionClient;

export type SiwesRow = { code: string; title: string; level: number | null; semester: number | null };

export const SIWES_SEMESTER_CODE = "SIWES_SEMESTER";

/** The refusal for one row, given the draft's answer and length; null when the row may go there. */
export function siwesRowRefusal(
  row: SiwesRow,
  offersSiwes: boolean | null | undefined,
  durationYears: number | null | undefined,
): string | null {
  if (offersSiwes !== true) return null;
  const place = siwesSemesterFor(durationYears);
  if (!place) return null;
  if (row.level !== place.level || row.semester !== place.semester) return null;
  if (isGeneralEducationCode(row.code) || isSiwesTitle(row.title)) return null;
  return `SIWES has ${siwesPlaceLabel(place)} to itself: the programme runs SIWES, so no other course may go in that semester. Put ${row.code || "this course"} in another semester.`;
}

/** The first refusal among the rows for this draft, or null when all may be saved. */
export async function siwesSemesterRefusal(db: Db, submissionId: string, rows: SiwesRow[]): Promise<string | null> {
  if (rows.length === 0) return null;
  const draft = await db.submission.findUnique({
    where: { id: submissionId },
    select: { offersSiwes: true, programme: { select: { duration: true } } },
  });
  if (!draft || draft.offersSiwes !== true) return null;
  for (const row of rows) {
    const refusal = siwesRowRefusal(row, draft.offersSiwes, draft.programme.duration);
    if (refusal) return refusal;
  }
  return null;
}
