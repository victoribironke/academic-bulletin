/**
 * Task L2: Academic Planning's control tower, one view of the whole cycle:
 * all 10 phases with dates and days left; every Head of Department's desk
 * with its status (section 7.2), in Departmental Drafting and Revision; each
 * DAP officer's vetting queue (R4); a school-by-section grid; who has never
 * signed in; drafts untouched for 7 days; missed checkpoints; GRACE pass
 * rate by school; the Ask DAP queue and reply times; and the reminder
 * agent's messages. The weekly summary for the Deputy Director is built from the same.
 */
import prisma from "@/lib/prisma";
import { calendarNow } from "@/lib/clock";
import { loadActiveCycleCalendar, phaseList, type PhaseListRow } from "@/lib/calendar/desk";
import { DEADLINE_STATUS_LABELS, type DeadlineStatus } from "@/lib/calendar/countdown";
import { programmeDeskStatuses } from "@/lib/desk/programme-status";
import { officerDesk, revisionDesks } from "@/lib/desk/later-phases";
import { progressForDrafts } from "@/lib/submissions/section-status";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { PHASE_NAMES } from "@/lib/submissions/phases";

const DAY_MS = 24 * 60 * 60 * 1000;
export const UNTOUCHED_DAYS = 7;

export type DeskRow = { submissionId: string; programme: string; department: string; school: string; status: DeadlineStatus; label: string; reason: string };
export type OfficerRow = {
  id: string;
  name: string;
  /** Programmes waiting for the officer's decision, given to them, and decided. */
  waiting: number;
  given: number;
  decided: number;
  status: DeadlineStatus;
  label: string;
  reason: string;
};
export type GridCell = { complete: number; total: number };
export type ControlTower = {
  cycle: { id: string; name: string } | null;
  generatedAt: string;
  phases: PhaseListRow[];
  desks: { counts: Record<DeadlineStatus, number>; rows: DeskRow[] };
  /** R4: each DAP officer with programmes given to them for vetting. */
  officers: OfficerRow[];
  grid: { sections: { key: string; title: string }[]; schools: { id: string; name: string; code: string; programmes: number; cells: Record<string, GridCell> }[] };
  neverSignedIn: { id: string; name: string; role: string; unit: string | null; invitedAt: string | null }[];
  untouched: { submissionId: string; programme: string; school: string; lastWorked: string | null; days: number }[];
  missedCheckpoints: DeskRow[];
  grace: { school: string; checked: number; passed: number; rate: number | null }[];
  askDap: { open: number; overdue: number; answeredLast30: number; medianReplyHours: number | null };
  agent: { lastDays: number; byStatus: Record<string, number>; lastSentAt: string | null };
};

const name = (person: { firstName: string; lastName: string; title?: string | null }) => [person.title, person.firstName, person.lastName].filter(Boolean).join(" ");

export async function controlTower(nowArg?: Date): Promise<ControlTower> {
  const now = nowArg ?? (await calendarNow());
  const cycle = await prisma.reviewCycle.findFirst({ where: { isActive: true, archivedAt: null }, orderBy: { startedAt: "desc" }, select: { id: true, name: true } });
  const calendar = await loadActiveCycleCalendar();
  const empty: ControlTower = {
    cycle,
    generatedAt: now.toISOString(),
    phases: calendar ? phaseList(calendar, now) : [],
    desks: { counts: { ON_TRACK: 0, KEEP_AN_EYE: 0, AT_RISK: 0, OVERDUE: 0 }, rows: [] },
    officers: [],
    grid: { sections: Object.entries(SECTION_TITLES).map(([key, title]) => ({ key, title })), schools: [] },
    neverSignedIn: [],
    untouched: [],
    missedCheckpoints: [],
    grace: [],
    askDap: { open: 0, overdue: 0, answeredLast30: 0, medianReplyHours: null },
    agent: { lastDays: 14, byStatus: {}, lastSentAt: null },
  };
  if (!cycle) return empty;

  const drafts = await prisma.submission.findMany({
    where: { cycleId: cycle.id },
    orderBy: { programme: { name: "asc" } },
    select: {
      id: true,
      currentPhase: true,
      status: true,
      updatedAt: true,
      programme: {
        select: {
          id: true,
          name: true,
          departmentId: true,
          department: { select: { name: true, school: { select: { id: true, name: true, code: true } } } },
        },
      },
    },
  });
  const ids = drafts.map((draft) => draft.id);

  const [statuses, revising, officers, progress, activity, people, descriptions, questions, answered, messages, lastSent] = await Promise.all([
    calendar ? programmeDeskStatuses(calendar, drafts, now) : Promise.resolve(new Map()),
    calendar ? revisionDesks(calendar, drafts, now) : Promise.resolve(new Map()),
    calendar ? officerRows(calendar, now) : Promise.resolve([]),
    progressForDrafts(ids),
    prisma.activityLog.groupBy({ by: ["entityId"], where: { entityId: { in: ids } }, _max: { createdAt: true } }),
    prisma.user.findMany({
      where: { isActive: true, firstSignInAt: null, role: { in: ["HOD", "DEAN", "PROGRAMME_COORDINATOR", "LECTURER", "COMMITTEE_MEMBER"] } },
      orderBy: [{ role: "asc" }, { lastName: "asc" }],
      select: { id: true, title: true, firstName: true, lastName: true, role: true, invitedAt: true, department: { select: { name: true } }, school: { select: { name: true } } },
    }),
    prisma.courseDescription.findMany({
      where: { submission: { cycleId: cycle.id }, graceStatus: { in: ["COMPLIANT", "NEEDS_REVISION"] } },
      select: { gracePass: true, submission: { select: { programme: { select: { department: { select: { school: { select: { name: true } } } } } } } } },
    }),
    prisma.dapQuestion.findMany({ where: { status: "OPEN", submission: { cycleId: cycle.id } }, select: { dueAt: true } }),
    prisma.dapQuestion.findMany({
      where: { status: "ANSWERED", answeredAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
      select: { askedAt: true, answeredAt: true },
    }),
    prisma.agentMessage.groupBy({ by: ["status"], where: { forDate: { gte: new Date(now.getTime() - 14 * DAY_MS) } }, _count: { _all: true } }),
    prisma.agentMessage.findFirst({ where: { sentAt: { not: null } }, orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
  ]);

  // Every Head of Department's desk: each programme's draft at Departmental
  // Drafting, and from R4 at Departmental Revision (with the department).
  const rows: DeskRow[] = [];
  const counts: Record<DeadlineStatus, number> = { ON_TRACK: 0, KEEP_AN_EYE: 0, AT_RISK: 0, OVERDUE: 0 };
  for (const draft of drafts) {
    const status = revising.get(draft.id)?.status ?? statuses.get(draft.id);
    if (!status) continue;
    counts[status.status as DeadlineStatus] += 1;
    rows.push({
      submissionId: draft.id,
      programme: draft.programme.name,
      department: draft.programme.department.name,
      school: draft.programme.department.school.name,
      status: status.status,
      label: status.label ?? DEADLINE_STATUS_LABELS[status.status as DeadlineStatus],
      reason: status.reason,
    });
  }
  const order: DeadlineStatus[] = ["OVERDUE", "AT_RISK", "KEEP_AN_EYE", "ON_TRACK"];
  rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.programme.localeCompare(b.programme));

  // School by section: how many drafts have each section complete.
  const sections = Object.keys(SECTION_TITLES);
  const bySchool = new Map<string, ControlTower["grid"]["schools"][number]>();
  for (const draft of drafts) {
    const school = draft.programme.department.school;
    const entry = bySchool.get(school.id) ?? { id: school.id, name: school.name, code: school.code, programmes: 0, cells: Object.fromEntries(sections.map((key) => [key, { complete: 0, total: 0 }])) };
    entry.programmes += 1;
    const done = progress.get(draft.id);
    for (const key of sections) {
      const section = done?.sections.find((item) => item.key === key);
      entry.cells[key].total += 1;
      // A draft past Departmental Drafting counts as complete.
      if (section?.complete || draft.currentPhase > 1) entry.cells[key].complete += 1;
    }
    bySchool.set(school.id, entry);
  }

  // Drafts nobody has worked on for 7 days (still being drafted).
  const lastActivity = new Map(activity.map((row) => [row.entityId, row._max.createdAt]));
  const untouched = drafts
    .filter((draft) => draft.currentPhase === 1 && (draft.status === "DRAFT" || draft.status === "CORRECTIONS_REQUIRED"))
    .map((draft) => {
      const worked = [lastActivity.get(draft.id), draft.updatedAt].filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      return {
        submissionId: draft.id,
        programme: draft.programme.name,
        school: draft.programme.department.school.name,
        lastWorked: worked?.toISOString() ?? null,
        days: worked ? Math.floor((now.getTime() - worked.getTime()) / DAY_MS) : 999,
      };
    })
    .filter((item) => item.days >= UNTOUCHED_DAYS)
    .sort((a, b) => b.days - a.days);

  // GRACE pass rate by school, over descriptions with a result.
  const grace = new Map<string, { checked: number; passed: number }>();
  for (const description of descriptions) {
    const school = description.submission.programme.department.school.name;
    const entry = grace.get(school) ?? { checked: 0, passed: 0 };
    entry.checked += 1;
    if (description.gracePass) entry.passed += 1;
    grace.set(school, entry);
  }

  const replyHours = answered
    .filter((item) => item.answeredAt)
    .map((item) => (item.answeredAt!.getTime() - item.askedAt.getTime()) / 3_600_000)
    .sort((a, b) => a - b);
  const median = replyHours.length ? replyHours[Math.floor((replyHours.length - 1) / 2)] : null;

  return {
    ...empty,
    desks: { counts, rows },
    officers,
    grid: { sections: empty.grid.sections, schools: [...bySchool.values()].sort((a, b) => a.name.localeCompare(b.name)) },
    neverSignedIn: people.map((person) => ({
      id: person.id,
      name: name(person),
      role: person.role,
      unit: person.department?.name ?? person.school?.name ?? null,
      invitedAt: person.invitedAt?.toISOString() ?? null,
    })),
    untouched,
    missedCheckpoints: rows.filter((row) => /missed/i.test(row.reason)),
    grace: [...grace].map(([school, entry]) => ({ school, ...entry, rate: entry.checked ? Math.round((entry.passed / entry.checked) * 100) : null })).sort((a, b) => a.school.localeCompare(b.school)),
    askDap: {
      open: questions.length,
      overdue: questions.filter((question) => question.dueAt.getTime() < now.getTime()).length,
      answeredLast30: replyHours.length,
      medianReplyHours: median === null ? null : Math.round(median * 10) / 10,
    },
    agent: {
      lastDays: 14,
      byStatus: Object.fromEntries(messages.map((row) => [row.status, row._count._all])),
      lastSentAt: lastSent?.sentAt?.toISOString() ?? null,
    },
  };
}

/** The phase still to close next, for the summary's first line. */
export function currentPhaseLine(tower: ControlTower): string {
  const next = tower.phases.find((phase) => phase.daysLeft !== null && phase.daysLeft >= 0);
  if (!next) return "No phase dates are loaded for this cycle.";
  return `${PHASE_NAMES[next.phase] ?? next.name}: due ${next.due}, ${next.daysLeft === 0 ? "today" : `${next.daysLeft} day${next.daysLeft === 1 ? "" : "s"} left`}.`;
}

/** Each DAP officer with programmes given to them for vetting, worst first (R4). */
async function officerRows(calendar: NonNullable<Awaited<ReturnType<typeof loadActiveCycleCalendar>>>, now: Date): Promise<OfficerRow[]> {
  const people = await prisma.user.findMany({
    where: { role: "ADMIN", isActive: true, vettingQueue: { some: { cycleId: calendar.cycleId, currentPhase: { gte: 3 } } } },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    select: { id: true, title: true, firstName: true, lastName: true },
  });
  const rows: OfficerRow[] = [];
  for (const person of people) {
    const desk = await officerDesk(calendar, person.id, now);
    if (!desk) continue;
    rows.push({
      id: person.id,
      name: name(person),
      waiting: desk.waiting.length,
      given: desk.given,
      decided: desk.decided,
      status: desk.status.status,
      label: desk.status.label,
      reason: desk.status.reason,
    });
  }
  const order: DeadlineStatus[] = ["OVERDUE", "AT_RISK", "KEEP_AN_EYE", "ON_TRACK"];
  return rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name));
}
