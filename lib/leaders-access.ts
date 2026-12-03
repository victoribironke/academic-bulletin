/**
 * Who may change the Dean's and the Head of Department's records (DAP,
 * December 3, 2026): the office's own holder, Academic Planning and the
 * Super Administrator. The Head changes the department's record, the Dean the
 * school's; any time the draft they open it from is in an open cycle, not by
 * the draft's phase, since the record is the office's, not the draft's.
 *
 * Server only.
 */
import prisma from "@/lib/prisma";
import { type ApiUser, COMPLETED_CYCLE_MESSAGE, canViewSubmission } from "@/lib/api-auth";
import { ARCHIVED_DRAFT_MESSAGE } from "@/lib/cycles/archive";
import type { LeaderRole } from "@/lib/leaders";
import { NO_ACCESS } from "@/lib/messages";

export type LeaderPlace = { schoolId: string; schoolName: string; departmentId: string; departmentName: string };

/** The holder of the office, Academic Planning or the Super Administrator. */
export function holdsLeaderOffice(user: Pick<ApiUser, "role" | "schoolId" | "departmentId">, role: LeaderRole, place: Pick<LeaderPlace, "schoolId" | "departmentId">): boolean {
  if (user.role === "SUPER_ADMIN" || user.role === "ADMIN") return true;
  if (role === "hod") return user.role === "HOD" && user.departmentId === place.departmentId;
  return user.role === "DEAN" && user.schoolId === place.schoolId;
}

export function leaderOfficeRefusal(role: LeaderRole, place: LeaderPlace): string {
  return role === "dean"
    ? `Only the Dean of ${place.schoolName}, Academic Planning or the Super Administrator can change the Dean's details.`
    : `Only the Head of ${place.departmentName}, Academic Planning or the Super Administrator can change the Head of Department's details.`;
}

/** Where the draft sits, and whether its cycle still takes changes. */
export async function leaderPlace(submissionId: string): Promise<(LeaderPlace & { archived: boolean; completed: boolean }) | null> {
  const draft = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      cycle: { select: { archivedAt: true, completedAt: true } },
      programme: { select: { department: { select: { id: true, name: true, school: { select: { id: true, name: true } } } } } },
    },
  });
  if (!draft) return null;
  const department = draft.programme.department;
  return {
    schoolId: department.school.id,
    schoolName: department.school.name,
    departmentId: department.id,
    departmentName: department.name,
    archived: Boolean(draft.cycle?.archivedAt),
    completed: Boolean(draft.cycle?.completedAt),
  };
}

/** Which of the two records this person may change from this draft. */
export async function leaderEditRights(user: ApiUser, submissionId: string): Promise<Record<LeaderRole, boolean>> {
  // "View as" is read-only: the page shows the records without the controls.
  if (user.viewAsBy) return { dean: false, hod: false };
  const place = await leaderPlace(submissionId);
  if (!place || place.archived || place.completed || !(await canViewSubmission(user, submissionId))) return { dean: false, hod: false };
  return { dean: holdsLeaderOffice(user, "dean", place), hod: holdsLeaderOffice(user, "hod", place) };
}

export async function requireLeaderEdit(
  user: ApiUser,
  submissionId: string,
  role: LeaderRole,
): Promise<{ ok: true; place: LeaderPlace } | { ok: false; status: number; message: string }> {
  const place = await leaderPlace(submissionId);
  if (!place) return { ok: false, status: 404, message: "Submission not found" };
  if (!(await canViewSubmission(user, submissionId))) return { ok: false, status: 403, message: NO_ACCESS };
  if (place.archived) return { ok: false, status: 409, message: ARCHIVED_DRAFT_MESSAGE };
  if (place.completed) return { ok: false, status: 409, message: COMPLETED_CYCLE_MESSAGE };
  if (!holdsLeaderOffice(user, role, place)) return { ok: false, status: 403, message: leaderOfficeRefusal(role, place) };
  return { ok: true, place };
}
