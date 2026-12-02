import prisma from "@/lib/prisma";
import {
  canAccessDepartment,
  canReadSubmission,
  isAdministrator,
  type ApiUser,
} from "@/lib/api-auth";

export async function canExportBulletin(
  user: ApiUser,
  scope: {
    level: string;
    submissionId?: string | null;
    programmeId?: string | null;
    departmentId?: string | null;
    schoolId?: string | null;
    /** College level: the college's name (School.collegeName). */
    college?: string | null;
  },
): Promise<boolean> {
  if (scope.submissionId) {
    const submission = await prisma.submission.findUnique({
      where: { id: scope.submissionId },
      select: {
        programmeId: true,
        programme: { select: { departmentId: true } },
      },
    });

    if (!submission || !(await canReadSubmission(user, scope.submissionId))) {
      return false;
    }
    if (scope.programmeId && scope.programmeId !== submission.programmeId) {
      return false;
    }
    if (
      scope.departmentId &&
      scope.departmentId !== submission.programme.departmentId
    ) {
      return false;
    }
    return true;
  }

  // DAP, December 2, 2026: the whole university is the Super Administrator's to generate.
  if (scope.level === "institution") return user.role === "SUPER_ADMIN";

  // A college: Academic Planning, or the Dean of a school in it.
  if (scope.level === "college") {
    if (!scope.college) return false;
    if (isAdministrator(user)) return true;
    if (user.role !== "DEAN" || !user.schoolId) return false;
    const school = await prisma.school.findUnique({ where: { id: user.schoolId }, select: { collegeName: true } });
    return Boolean(school?.collegeName) && school!.collegeName === scope.college;
  }

  if (scope.level === "school") {
    return (
      isAdministrator(user) ||
      (user.role === "DEAN" && user.schoolId === scope.schoolId)
    );
  }

  if (scope.departmentId) {
    return canAccessDepartment(user, scope.departmentId);
  }

  if (scope.programmeId) {
    const programme = await prisma.programme.findUnique({
      where: { id: scope.programmeId },
      select: { departmentId: true },
    });
    return programme
      ? canAccessDepartment(user, programme.departmentId)
      : false;
  }

  return false;
}
