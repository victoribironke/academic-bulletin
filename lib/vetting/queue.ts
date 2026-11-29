/**
 * Task N1: Academic Planning's vetting queues: every programme waiting for
 * vetting (Phase 3) or in Departmental Revision (Phase 4), with its officer,
 * when it arrived, days left, checklist progress and revision items. An
 * officer's own queue is the ones given to them.
 */
import prisma from "@/lib/prisma";
import { calendarNow } from "@/lib/clock";
import { loadActiveCycleCalendar } from "@/lib/calendar/desk";
import { dateKeyAt, daysBetween, formatLongDate } from "@/lib/calendar/dates";
import { checklistDone, readChecklist, emptyChecklist } from "@/lib/vetting/vetting";

export type QueueRow = {
  submissionId: string;
  programme: string;
  department: string;
  school: string;
  schoolId: string;
  phase: number;
  status: string;
  stage: string;
  officer: { id: string; name: string } | null;
  arrivedAt: string | null;
  due: { date: string; daysLeft: number } | null;
  checklist: { done: number; total: number };
  items: { open: number; fixed: number; verified: number };
};

const STAGES: Record<string, string> = {
  "3:IN_REVIEW": "Waiting for vetting",
  "4:CORRECTIONS_REQUIRED": "With the department for revision",
  "4:IN_REVIEW": "Resubmitted: verify the revision",
};

export async function vettingQueue(options: { officerId?: string } = {}): Promise<QueueRow[]> {
  const [cycle, calendar, now] = await Promise.all([
    prisma.reviewCycle.findFirst({ where: { isActive: true, archivedAt: null }, orderBy: { startedAt: "desc" }, select: { id: true } }),
    loadActiveCycleCalendar(),
    calendarNow(),
  ]);
  if (!cycle) return [];
  const drafts = await prisma.submission.findMany({
    where: {
      cycleId: cycle.id,
      OR: [{ currentPhase: 3, status: "IN_REVIEW" }, { currentPhase: 4, status: { in: ["CORRECTIONS_REQUIRED", "IN_REVIEW"] } }],
      ...(options.officerId && { vettingOfficerId: options.officerId }),
    },
    orderBy: [{ currentPhase: "asc" }, { programme: { name: "asc" } }],
    select: {
      id: true,
      currentPhase: true,
      status: true,
      vettingOfficer: { select: { id: true, firstName: true, lastName: true } },
      vettingReview: { select: { checklist: true } },
      programme: { select: { name: true, department: { select: { name: true, school: { select: { id: true, name: true } } } } } },
      phaseTransitions: {
        where: { OR: [{ toPhase: 3, fromPhase: { lt: 3 } }, { action: "REJECT", toPhase: 4 }] },
        orderBy: { transitionedAt: "desc" },
        select: { id: true, toPhase: true, action: true, transitionedAt: true },
      },
      comments: { where: { type: "REVISION" }, select: { transitionId: true, status: true, verifiedAt: true } },
    },
  });
  const today = dateKeyAt(now);
  const phaseDue = (phase: number) => calendar?.phases.find((row) => row.phase === phase)?.dueAt ?? null;
  return drafts.map((draft) => {
    const arrived = draft.phaseTransitions.find((row) => row.toPhase === 3);
    const request = draft.phaseTransitions.find((row) => row.action === "REJECT");
    const items = draft.comments.filter((comment) => request && comment.transitionId === request.id);
    const dueDate = phaseDue(draft.currentPhase === 3 ? 3 : 4);
    const checklist = draft.vettingReview ? readChecklist(draft.vettingReview.checklist, false) : emptyChecklist();
    const progress = checklistDone(checklist);
    return {
      submissionId: draft.id,
      programme: draft.programme.name,
      department: draft.programme.department.name,
      school: draft.programme.department.school.name,
      schoolId: draft.programme.department.school.id,
      phase: draft.currentPhase,
      status: draft.status,
      stage: STAGES[`${draft.currentPhase}:${draft.status}`] ?? "",
      officer: draft.vettingOfficer ? { id: draft.vettingOfficer.id, name: `${draft.vettingOfficer.firstName} ${draft.vettingOfficer.lastName}`.trim() } : null,
      arrivedAt: arrived?.transitionedAt.toISOString() ?? null,
      due: dueDate ? { date: formatLongDate(dueDate), daysLeft: daysBetween(today, dueDate) } : null,
      checklist: { done: progress.done, total: progress.total },
      items: {
        open: items.filter((item) => item.status === "OPEN").length,
        fixed: items.filter((item) => item.status === "RESOLVED" && !item.verifiedAt).length,
        verified: items.filter((item) => item.verifiedAt).length,
      },
    };
  });
}

/** Everyone who can vet: Academic Planning admins and Super Administrators. */
export async function vettingOfficers() {
  const people = await prisma.user.findMany({
    where: { isActive: true, role: { in: ["ADMIN", "SUPER_ADMIN"] } },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    select: { id: true, title: true, firstName: true, lastName: true, role: true, school: { select: { name: true } } },
  });
  return people.map((person) => ({
    id: person.id,
    name: [person.title, person.firstName, person.lastName].filter(Boolean).join(" "),
    school: person.school?.name ?? null,
    role: person.role,
  }));
}
