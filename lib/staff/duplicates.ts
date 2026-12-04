/**
 * DAP, December 3, 2026: one Staff Directory entry per person in a department.
 * Server only; the keys are in lib/validation/staff-entry.ts.
 */
import prisma from "@/lib/prisma";
import { formatStaffName } from "@/lib/validation/name-format";
import { staffDuplicateKeys, staffDuplicateProbes } from "@/lib/validation/staff-entry";

type Person = { email?: string | null; surname?: string | null; firstName?: string | null; middleName?: string | null };

/** The department's existing entry for this person, if any (leaving out the entry being edited). */
export async function findStaffDuplicate(departmentId: string, person: Person, excludeId?: string) {
  const keys = new Set(staffDuplicateProbes(person));
  if (keys.size === 0) return null;
  const rows = await prisma.staff.findMany({
    where: { departmentId, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, title: true, surname: true, firstName: true, middleName: true, email: true, isActive: true },
  });
  return rows.find((row) => staffDuplicateKeys(row).some((key) => keys.has(key))) ?? null;
}

export function staffDuplicateMessage(row: { title: string; surname: string; firstName: string; middleName?: string | null; email?: string | null; isActive?: boolean }, person: Person): string {
  const sameEmail = Boolean(person.email?.trim() && row.email && row.email.toLowerCase() === person.email.trim().toLowerCase());
  // Matched by name, without the middle name the entry has: it may be someone else.
  const middleMissing = !sameEmail && !person.middleName?.trim() && Boolean(row.middleName?.trim());
  return `${formatStaffName(row)} is already in this department's Staff Directory${sameEmail ? " with that email" : ""}${row.isActive === false ? " (marked inactive)" : ""}. Edit that entry instead of adding another.${middleMissing ? " If this is someone else, add their middle name." : ""}`;
}
