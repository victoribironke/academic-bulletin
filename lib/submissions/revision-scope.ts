/**
 * Task N2 (Appendix B, Phase 4): at Departmental Revision the Head of
 * Department edits the flagged items only. A change to a section no
 * revision item names is refused, with the sections that may change.
 */
import prisma from "@/lib/prisma";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { FIELD_SECTIONS } from "@/lib/submissions/field-sections";

/** The sections DAP's latest request flagged, while the department is revising; null otherwise. */
export async function flaggedSections(submissionId: string): Promise<Set<string> | null> {
  const submission = await prisma.submission.findUnique({ where: { id: submissionId }, select: { currentPhase: true, status: true } });
  if (!submission || submission.currentPhase !== 4 || submission.status !== "CORRECTIONS_REQUIRED") return null;
  const request = await prisma.phaseTransition.findFirst({
    where: { submissionId, action: "REJECT", toPhase: 4 },
    orderBy: { transitionedAt: "desc" },
    select: { id: true },
  });
  if (!request) return null;
  const items = await prisma.comment.findMany({ where: { submissionId, type: "REVISION", transitionId: request.id }, select: { section: true } });
  return new Set(items.map((item) => item.section).filter((section): section is string => Boolean(section)));
}

/** The refusal for changing these sections now, or null when they may change. */
export async function revisionScopeBlock(submissionId: string, sections: string[]): Promise<string | null> {
  if (sections.length === 0) return null;
  const flagged = await flaggedSections(submissionId);
  if (!flagged) return null;
  const outside = [...new Set(sections)].filter((section) => !flagged.has(section));
  if (outside.length === 0) return null;
  const allowed = [...flagged].map((section) => SECTION_TITLES[section] ?? section).join(", ");
  return `At Departmental Revision only the sections Academic Planning flagged can change (${allowed || "none"}). ${outside
    .map((section) => SECTION_TITLES[section] ?? section)
    .join(", ")} ${outside.length === 1 ? "isn't" : "aren't"} one of them; ask DAP if it must change.`;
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
