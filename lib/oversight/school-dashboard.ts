/**
 * The Dean's Home (site restructure, Stage 2, December 2, 2026): every
 * department and programme in the school, with its Head, when the department
 * last signed in, when anyone last worked on the draft, its honest progress,
 * its status, and its 70/30 share and SIWES semester, worked out with the
 * checks' own functions. Useful from the first day of drafting.
 */
import prisma from "@/lib/prisma";
import { loadActiveCycleCalendar } from "@/lib/calendar/desk";
import { calendarNow } from "@/lib/clock";
import { programmeDeskStatuses, latestSignInByDepartment } from "@/lib/desk/programme-status";
import type { DeadlineStatus } from "@/lib/calendar/countdown";
import { progressForDrafts } from "@/lib/submissions/section-status";
import { isGeneralEducationCode } from "@/lib/courses/general-education";
import { nationalShare, siwesProblems, type NationalList } from "@/lib/checks/national-share";

export type SchoolDashboardRow = {
  submissionId: string;
  programme: string;
  department: string;
  head: string | null;
  lastSignIn: string | null;
  lastWorked: string | null;
  progress: number;
  phase: number;
  status: DeadlineStatus | null;
  statusLabel: string | null;
  reason: string | null;
  /** National (NUC) share 0 to 1; null with nothing to count. */
  share: number | null;
  missingCore: number;
  siwesToFix: boolean;
};

export type SchoolDashboard = {
  school: { id: string; name: string };
  cycle: { id: string; name: string } | null;
  rows: SchoolDashboardRow[];
};

const personName = (person: { title: string | null; firstName: string; lastName: string }) =>
  [person.title, person.firstName, person.lastName].filter(Boolean).join(" ");

export async function schoolDashboard(schoolId: string, nowArg?: Date): Promise<SchoolDashboard | null> {
  const school = await prisma.school.findUnique({ where: { id: schoolId }, select: { id: true, name: true } });
  if (!school) return null;
  const cycle = await prisma.reviewCycle.findFirst({ where: { isActive: true, archivedAt: null }, orderBy: { startedAt: "desc" }, select: { id: true, name: true } });
  if (!cycle) return { school, cycle: null, rows: [] };
  const now = nowArg ?? (await calendarNow());
  const drafts = await prisma.submission.findMany({
    where: { cycleId: cycle.id, programme: { department: { schoolId } } },
    orderBy: [{ programme: { department: { name: "asc" } } }, { programme: { name: "asc" } }],
    select: {
      id: true,
      currentPhase: true,
      status: true,
      updatedAt: true,
      offersSiwes: true,
      programme: { select: { id: true, name: true, departmentId: true, duration: true, department: { select: { name: true } } } },
      courses: {
        select: { code: true, title: true, units: true, level: true, semester: true, status: true, electiveGroupId: true, nationalCode: true, nationalLinkConfirmedAt: true },
      },
      electiveGroups: { select: { id: true, chooseUnits: true } },
    },
  });
  const ids = drafts.map((draft) => draft.id);
  const departmentIds = [...new Set(drafts.map((draft) => draft.programme.departmentId))];
  const programmeIds = drafts.map((draft) => draft.programme.id);
  const [calendar, progress, people, activity, links] = await Promise.all([
    loadActiveCycleCalendar(),
    progressForDrafts(ids),
    prisma.user.findMany({
      where: { departmentId: { in: departmentIds }, role: { in: ["HOD", "PROGRAMME_COORDINATOR"] }, isActive: true },
      select: { departmentId: true, role: true, title: true, firstName: true, lastName: true, lastActiveAt: true, firstSignInAt: true },
    }),
    prisma.activityLog.groupBy({ by: ["entityId"], where: { entityId: { in: ids } }, _max: { createdAt: true } }),
    prisma.programmeCourse.findMany({
      where: { programmeId: { in: programmeIds }, course: { curriculumSource: { startsWith: "CCMAS" } } },
      select: { programmeId: true, isCore: true, titleOverride: true, unitsOverride: true, levelOverride: true, course: { select: { code: true, title: true, units: true, level: true } } },
    }),
  ]);
  const statuses = calendar ? await programmeDeskStatuses(calendar, drafts, now) : new Map();
  const signedIn = latestSignInByDepartment(people);
  const heads = new Map(people.filter((person) => person.role === "HOD" && person.departmentId).map((person) => [person.departmentId as string, personName(person)]));
  const worked = new Map(activity.map((row) => [row.entityId, row._max.createdAt]));
  const lists = new Map<string, NationalList>();
  for (const link of links) {
    const list = lists.get(link.programmeId) ?? { known: true, courses: [] };
    list.courses.push({
      code: link.course.code,
      title: link.titleOverride ?? link.course.title,
      units: link.unitsOverride ?? link.course.units,
      level: link.levelOverride ?? link.course.level,
      core: link.isCore,
    });
    lists.set(link.programmeId, list);
  }

  const rows = drafts.map((draft): SchoolDashboardRow => {
    const courses = draft.courses.map((course) => ({
      ...course,
      generalEducation: isGeneralEducationCode(course.code),
      nationalLinkConfirmed: Boolean(course.nationalLinkConfirmedAt),
    }));
    const share = nationalShare(courses, draft.electiveGroups, lists.get(draft.programme.id) ?? { known: false, courses: [] });
    const status = statuses.get(draft.id) ?? null;
    const lastWorked = [worked.get(draft.id), draft.updatedAt].filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    return {
      submissionId: draft.id,
      programme: draft.programme.name,
      department: draft.programme.department.name,
      head: heads.get(draft.programme.departmentId) ?? null,
      lastSignIn: signedIn.get(draft.programme.departmentId)?.toISOString() ?? null,
      lastWorked: lastWorked?.toISOString() ?? null,
      progress: progress.get(draft.id)?.percentage ?? 0,
      phase: draft.currentPhase,
      status: status?.status ?? null,
      statusLabel: status?.label ?? null,
      reason: status?.reason ?? null,
      share: share.share,
      missingCore: share.missing.length,
      siwesToFix: siwesProblems(courses, draft.programme.duration, draft.offersSiwes).some((problem) => problem.kind !== "UNANSWERED"),
    };
  });
  return { school, cycle, rows };
}
