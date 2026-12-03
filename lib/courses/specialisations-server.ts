/**
 * Specialisations inside a programme (DAP, December 3, 2026), on the server:
 * listing them and reading a course's specialisation from a request.
 */
import prisma from "@/lib/prisma";

/** A draft's specialisations, in the Head's order, with how many courses each holds. */
export async function listSpecialisations(submissionId: string) {
  const rows = await prisma.specialisation.findMany({
    where: { submissionId },
    orderBy: [{ position: "asc" }, { name: "asc" }],
    select: { id: true, name: true, _count: { select: { courses: true } } },
  });
  return rows.map((row) => ({ id: row.id, name: row.name, courses: row._count.courses }));
}

/** A course's specialisation from a request: undefined (unchanged), null (common) or one of this draft's. */
export async function readSpecialisation(
  value: unknown,
  submissionId: string,
): Promise<{ ok: true; value: string | null | undefined } | { ok: false }> {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const found = await prisma.specialisation.findFirst({ where: { id: value, submissionId }, select: { id: true } });
  return found ? { ok: true, value: found.id } : { ok: false };
}

export const SPECIALISATION_RULE_MESSAGE = "That specialisation isn't on this programme's draft.";
