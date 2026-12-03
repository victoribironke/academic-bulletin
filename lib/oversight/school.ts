/**
 * Task L1: the Dean's school workspace. Every programme in the school with
 * its stage, readiness and days left, reviewable as soon as it arrives, and
 * the school-wide checks across them. Academic Planning can open any
 * school's workspace.
 */
import prisma from "@/lib/prisma";
import { calendarNow } from "@/lib/clock";
import { extensionFor, loadActiveCycleCalendar, phaseCountdown } from "@/lib/calendar/desk";
import { loadDraftData, runChecks } from "@/lib/checks/run";
import { PHASE_NAMES, STATUS_LABELS } from "@/lib/submissions/phases";
import { schoolChecks, type SchoolFinding } from "@/lib/oversight/school-checks";

export type SchoolProgrammeRow = {
  submissionId: string;
  programme: string;
  code: string;
  department: string;
  phase: number;
  stage: string;
  status: string;
  statusLabel: string;
  /** Waiting for the Dean at School Board Harmonisation. */
  reviewable: boolean;
  openedByDean: boolean;
  submittedAt: string | null;
  mustFix: number;
  toCheck: number;
  /** The deadline of the phase it is in, when the calendar has one. */
  deadline: { headline: string; dueLine: string; state: string; days: number } | null;
  revisionItems: { open: number; dueAt: string | null };
};

export type SchoolWorkspace = {
  school: { id: string; name: string; code: string; dean: string | null };
  cycle: { id: string; name: string } | null;
  deanDeadline: { headline: string; dueLine: string; nextLine: string | null; state: string } | null;
  programmes: SchoolProgrammeRow[];
  findings: SchoolFinding[];
};

export async function schoolWorkspace(schoolId: string): Promise<SchoolWorkspace | null> {
  const school = await prisma.school.findUnique({
    where: { id: schoolId },
    select: { id: true, name: true, code: true, deanTitle: true, deanName: true, deanCapacity: true },
  });
  if (!school) return null;
  const [cycle, calendar, now, deans] = await Promise.all([
    prisma.reviewCycle.findFirst({
      where: { isActive: true, archivedAt: null },
      orderBy: { startedAt: "desc" },
      select: { id: true, name: true },
    }),
    loadActiveCycleCalendar(),
    calendarNow(),
    prisma.user.findMany({ where: { role: "DEAN", schoolId, isActive: true }, select: { id: true } }),
  ]);
  const dean = school.deanName
    ? `${[school.deanTitle, school.deanName].filter(Boolean).join(" ")}${school.deanCapacity === "ACTING" ? " (Acting)" : ""}`
    : null;
  if (!cycle) return { school: { id: school.id, name: school.name, code: school.code, dean }, cycle: null, deanDeadline: null, programmes: [], findings: [] };

  const drafts = await prisma.submission.findMany({
    where: { cycleId: cycle.id, programme: { department: { schoolId } } },
    orderBy: { programme: { name: "asc" } },
    select: {
      id: true,
      currentPhase: true,
      status: true,
      submittedAt: true,
      openedByDeanAt: true,
      programme: { select: { id: true, name: true, code: true, departmentId: true, department: { select: { name: true } } } },
      comments: { where: { type: "REVISION", status: "OPEN" }, select: { dueAt: true }, orderBy: { dueAt: "asc" } },
    },
  });

  const deanExtension = calendar ? extensionFor(calendar, 2, { userIds: deans.map((person) => person.id) }) : null;
  const deanCountdown = calendar ? phaseCountdown(calendar, 2, now, deanExtension, "DEAN") : null;

  const loaded = await Promise.all(
    drafts.map(async (draft) => {
      const data = await loadDraftData(draft.id);
      const results = await runChecks(draft.id, data);
      return { draft, data, results };
    }),
  );

  const programmes: SchoolProgrammeRow[] = loaded.map(({ draft, results }) => {
    const countdown =
      !calendar || draft.status === "APPROVED"
        ? null
        : draft.currentPhase === 1
          ? phaseCountdown(
              calendar,
              1,
              now,
              extensionFor(calendar, 1, { departmentIds: [draft.programme.departmentId], programmeIds: [draft.programme.id] }),
              "HOD",
            )
          : draft.currentPhase === 2
            ? deanCountdown
            : null;
    return {
      submissionId: draft.id,
      programme: draft.programme.name,
      code: draft.programme.code,
      department: draft.programme.department.name,
      phase: draft.currentPhase,
      stage: PHASE_NAMES[draft.currentPhase] ?? `Phase ${draft.currentPhase}`,
      status: draft.status,
      statusLabel: STATUS_LABELS[draft.status],
      reviewable: draft.currentPhase === 2 && draft.status === "IN_REVIEW",
      openedByDean: Boolean(draft.openedByDeanAt),
      submittedAt: draft.submittedAt?.toISOString() ?? null,
      mustFix: results.filter((result) => result.level === "MUST").length,
      toCheck: results.filter((result) => result.level === "CHECK" && !result.accepted).length,
      deadline: countdown ? { headline: countdown.headline, dueLine: countdown.dueLine, state: countdown.state, days: countdown.days } : null,
      revisionItems: { open: draft.comments.length, dueAt: draft.comments[0]?.dueAt?.toISOString() ?? null },
    };
  });

  const findings = schoolChecks(
    loaded.map(({ draft, data, results }) => ({
      submissionId: draft.id,
      programme: draft.programme.name,
      courses: data.courses,
      loadFindings: results.filter((result) => result.rule === "V3" && !result.accepted),
    })),
  );

  return {
    school: { id: school.id, name: school.name, code: school.code, dean },
    cycle,
    deanDeadline: deanCountdown
      ? { headline: deanCountdown.headline, dueLine: deanCountdown.dueLine, nextLine: deanCountdown.nextLine, state: deanCountdown.state }
      : null,
    programmes,
    findings,
  };
}
