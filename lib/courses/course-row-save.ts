/**
 * Saving Course Structure (UAT simulation, December 4, 2026). A save sends
 * only the rows whose saved fields changed since the last load or save, so a
 * Head on a weak signal isn't sending every row of the programme each time,
 * and a row nobody touched can't fail the save. When the server refuses a
 * row, the Head sees its reason (the SIWES semester, a repeated code), not
 * only "Failed to create".
 */

/** The fields the table sends for a row (PATCH /api/courses/[id]). */
export const SAVED_COURSE_FIELDS = [
  "code",
  "title",
  "units",
  "status",
  "semester",
  "level",
  "prerequisites",
  "masterCourseId",
  "lectureHours",
  "practicalHours",
  "electiveGroupId",
  "specialisationId",
] as const;

const NUMBER_FIELDS = new Set<string>(["units", "semester", "level", "lectureHours", "practicalHours"]);

function comparable(key: string, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const text = value.replace(/\s+/g, " ").trim();
    if (!text) return null;
    if (NUMBER_FIELDS.has(key) && Number.isFinite(Number(text))) return Number(text);
    return text;
  }
  return value;
}

/**
 * A row's saved fields as one string: equal for a row as the server returned
 * it and the same row about to be sent unchanged.
 */
export function courseRowPrint(row: Record<string, unknown>): string {
  return JSON.stringify(SAVED_COURSE_FIELDS.map((key) => comparable(key, row[key])));
}

/** One line for the save's error message, with the server's reason when it gave one. */
export async function courseRefusalLine(res: Response, code: string, adding: boolean): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const reason = typeof body?.error === "string" ? body.error.trim() : "";
  const name = code.trim() || (adding ? "A new course" : "A course");
  if (reason) return `${name}: ${reason}`;
  return adding ? `${name} wasn't added.` : `${name} wasn't saved.`;
}
