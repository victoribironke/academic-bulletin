/**
 * DAP, December 3, 2026: a programme's admission and graduation requirements
 * are its own. When one is word for word the same as a programme's in another
 * department (often the 2023-2027 text, which some programmes shared), the
 * Head is asked to make it this programme's own or to accept it with a
 * reason. Programmes in the same department may share text (task G8 copies
 * it between them on purpose), so they are not compared.
 */
import type { SectionKey } from "@/lib/checks/rules";

export const REQUIREMENT_FIELDS = [
  { field: "utmeRequirements", label: "UTME requirements", section: "admission" },
  { field: "directEntryRequirements", label: "Direct Entry requirements", section: "admission" },
  { field: "transferRequirements", label: "Transfer requirements", section: "admission" },
  { field: "graduationRequirements", label: "Graduation requirements", section: "graduation" },
] as const satisfies readonly { field: string; label: string; section: SectionKey }[];

export type RequirementField = (typeof REQUIREMENT_FIELDS)[number]["field"];

/** Short stock lines ("As approved by Senate.") are not compared. */
export const MIN_COMPARED_WORDS = 12;

/** The words of a requirement, ignoring formatting, spacing and case. */
export function requirementKey(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return text.split(" ").filter(Boolean).length >= MIN_COMPARED_WORDS ? text : "";
}

export type CopiedRequirement = {
  field: RequirementField;
  label: string;
  section: SectionKey;
  /** "Electrical and Electronics Engineering (Department of ...)" */
  programmes: string[];
};

export function copiedRequirements(
  own: Record<string, unknown> | null,
  others: { programme: string; department: string; content: Partial<Record<RequirementField, unknown>> | null }[],
): CopiedRequirement[] {
  const found: CopiedRequirement[] = [];
  for (const { field, label, section } of REQUIREMENT_FIELDS) {
    const key = requirementKey(own?.[field]);
    if (!key) continue;
    const programmes = others
      .filter((other) => requirementKey(other.content?.[field]) === key)
      .map((other) => `${other.programme} (${other.department})`)
      .sort();
    if (programmes.length) found.push({ field, label, section, programmes });
  }
  return found;
}
