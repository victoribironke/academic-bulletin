/**
 * Task N2 (Appendix B, Phase 4), widened in the site restructure, Stage 3
 * (December 2, 2026): while a programme is sent back, the department edits
 * the flagged items only. That holds for a Dean's return from School Board
 * Harmonisation, Academic Planning's request for revision, and the Super
 * Administrator's late reopening. A change to a section no revision item
 * names is refused, with the sections that may change.
 */
import prisma from "@/lib/prisma";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { FIELD_SECTIONS } from "@/lib/submissions/field-sections";

/** Send-backs whose revision items limit what the department may change. */
const SEND_BACK_ACTIONS = ["RETURN", "REJECT", "REOPEN"];

type FlaggedScope = { sections: Set<string>; by: "DEAN" | "DAP" };

/** The sections the open send-back flagged, and who sent it; null when nothing limits the department. */
export async function flaggedScope(submissionId: string): Promise<FlaggedScope | null> {
  const submission = await prisma.submission.findUnique({ where: { id: submissionId }, select: { currentPhase: true, status: true } });
  if (!submission || submission.status !== "CORRECTIONS_REQUIRED" || ![1, 4].includes(submission.currentPhase)) return null;
  const sendBack = await prisma.phaseTransition.findFirst({
    where: { submissionId, toPhase: submission.currentPhase, action: { in: SEND_BACK_ACTIONS } },
    orderBy: { transitionedAt: "desc" },
    select: { id: true },
  });
  if (!sendBack) return null;
  const items = await prisma.comment.findMany({ where: { submissionId, type: "REVISION", transitionId: sendBack.id }, select: { section: true } });
  // A return from before items were required (or without any) limits nothing.
  if (items.length === 0) return null;
  return {
    sections: new Set(items.map((item) => item.section).filter((section): section is string => Boolean(section))),
    by: submission.currentPhase === 1 ? "DEAN" : "DAP",
  };
}

/** The sections the open send-back flagged, while the department is revising; null otherwise. */
export async function flaggedSections(submissionId: string): Promise<Set<string> | null> {
  return (await flaggedScope(submissionId))?.sections ?? null;
}

/** The refusal for changing these sections now, or null when they may change. */
export async function revisionScopeBlock(submissionId: string, sections: string[]): Promise<string | null> {
  if (sections.length === 0) return null;
  const scope = await flaggedScope(submissionId);
  if (!scope) return null;
  const outside = [...new Set(sections)].filter((section) => !scope.sections.has(section));
  if (outside.length === 0) return null;
  const allowed = [...scope.sections].map((section) => SECTION_TITLES[section] ?? section).join(", ");
  const opening =
    scope.by === "DEAN"
      ? `While the Dean's return is open, only the sections the Dean flagged can change (${allowed || "none"}).`
      : `At Departmental Revision only the sections Academic Planning flagged can change (${allowed || "none"}).`;
  return `${opening} ${outside
    .map((section) => SECTION_TITLES[section] ?? section)
    .join(", ")} ${outside.length === 1 ? "isn't" : "aren't"} one of them; ask ${scope.by === "DEAN" ? "the Dean" : "DAP"} if it must change.`;
}

/**
 * Why a lecturer can't change course descriptions now, or null when they can.
 * Held to the flagged sections like the Head (DAP, December 29, 2026).
 */
export async function lecturerScopeBlock(submissionId: string): Promise<string | null> {
  const scope = await flaggedScope(submissionId);
  if (!scope || scope.sections.has("descriptions")) return null;
  const by = scope.by === "DEAN" ? "Dean" : "DAP";
  return `The programme was sent back by ${by === "Dean" ? "the Dean" : by} for changes to other sections, so ${SECTION_TITLES.descriptions} can be read but not changed. Ask your Head of Department if this course must change.`;
}

/** The draft sections a content save touches (programme fields, photos, regulations). */
export function sectionsOfContent(content: unknown): string[] {
  if (!content || typeof content !== "object") return [];
  const sections = new Set<string>();
  for (const key of Object.keys(content as Record<string, unknown>)) {
    if (key === "programmeInfo") sections.add("deans_hods");
    else if (FIELD_SECTIONS[key]) sections.add(FIELD_SECTIONS[key]);
    else if (key === "centurySkills") sections.add("overview");
    else if (/^section[A-H]$/.test(key)) sections.add("regulations");
  }
  return [...sections];
}
