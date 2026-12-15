/**
 * Oversight: the Super Administrator's Home (site restructure, Stage 2,
 * December 2, 2026). "Needs you today", then one signal tile per area of the
 * cycle, each with a state and a link to the detail. The figures come from
 * the Control Tower (lib/oversight/control-tower.ts), which stays as the full
 * detail behind the tiles, plus the 70/30 and SIWES picture across every
 * programme, worked out with the checks' own function.
 */
import prisma from "@/lib/prisma";
import { controlTower, type ControlTower } from "@/lib/oversight/control-tower";
import { invitationsHold, uninvitedPeople } from "@/lib/people/invitations";
import { NATIONAL_SHARE_MIN, babcockCourses, hasInnovation, nationalShare, siwesProblems, type NationalList } from "@/lib/checks/national-share";
import { isGeneralEducationCode } from "@/lib/courses/general-education";

export type SignalState = "ok" | "watch" | "act" | "info";
export type Signal = { key: string; label: string; value: string; sub: string; state: SignalState; href: string };
export type NeedsYou = { label: string; href: string };

export type CurriculumPicture = {
  programmes: number;
  /** Programmes with courses to count, so with a 70/30 share. */
  measured: number;
  underShare: number;
  missingCore: number;
  siwesToFix: number;
  /** Babcock courses (the 30%) across every programme, and how many state their innovation. */
  babcockCourses: number;
  withInnovation: number;
};

export type Oversight = {
  cycle: ControlTower["cycle"];
  generatedAt: string;
  phases: ControlTower["phases"];
  needsYou: NeedsYou[];
  signals: Signal[];
};

/** The 70/30 and SIWES picture for every draft of the active cycle, in a few queries. */
export async function curriculumPicture(cycleId: string): Promise<CurriculumPicture> {
  const drafts = await prisma.submission.findMany({
    where: { cycleId },
    select: {
      programmeId: true,
      offersSiwes: true,
      programme: { select: { duration: true } },
      courses: {
        select: {
          code: true,
          title: true,
          units: true,
          level: true,
          semester: true,
          status: true,
          electiveGroupId: true,
          innovationTypes: true,
          innovationStatement: true,
          nationalCode: true,
          nationalLinkConfirmedAt: true,
        },
      },
      electiveGroups: { select: { id: true, chooseUnits: true } },
    },
  });
  const links = await prisma.programmeCourse.findMany({
    where: { programmeId: { in: drafts.map((draft) => draft.programmeId) }, course: { curriculumSource: { startsWith: "CCMAS" } } },
    select: { programmeId: true, isCore: true, titleOverride: true, unitsOverride: true, levelOverride: true, course: { select: { code: true, title: true, units: true, level: true } } },
  });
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
  const picture: CurriculumPicture = { programmes: drafts.length, measured: 0, underShare: 0, missingCore: 0, siwesToFix: 0, babcockCourses: 0, withInnovation: 0 };
  for (const draft of drafts) {
    const rows = draft.courses.map((course) => ({
      ...course,
      generalEducation: isGeneralEducationCode(course.code),
      nationalLinkConfirmed: Boolean(course.nationalLinkConfirmedAt),
    }));
    // A Head who hasn't answered the SIWES question yet isn't counted as a SIWES semester to fix.
    if (siwesProblems(rows, draft.programme.duration, draft.offersSiwes).some((problem) => problem.kind !== "UNANSWERED")) picture.siwesToFix += 1;
    const share = nationalShare(rows, draft.electiveGroups, lists.get(draft.programmeId) ?? { known: false, courses: [] });
    if (share.share !== null) picture.measured += 1;
    if (share.missing.length > 0) picture.missingCore += 1;
    const babcock = babcockCourses(rows);
    picture.babcockCourses += babcock.length;
    picture.withInnovation += babcock.filter(hasInnovation).length;
    if (share.share !== null && share.share < NATIONAL_SHARE_MIN) picture.underShare += 1;
  }
  return picture;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export async function oversight(now?: Date): Promise<Oversight> {
  const tower = await controlTower(now);
  const [curriculum, hold, waitingInvites, policyRows] = await Promise.all([
    tower.cycle ? curriculumPicture(tower.cycle.id) : Promise.resolve(null),
    invitationsHold(),
    uninvitedPeople(),
    // Stage 3: the new Academic Policy's suggestions.
    prisma.policySuggestion.groupBy({ by: ["status"], where: { status: { not: "WITHDRAWN" } }, _count: { _all: true } }),
  ]);
  const policyCount = (status?: string) =>
    policyRows.filter((row) => !status || row.status === status).reduce((sum, row) => sum + row._count._all, 0);
  const counts = tower.desks.counts;
  const programmes = tower.desks.rows.length;
  const cells = tower.grid.schools.flatMap((school) => Object.values(school.cells));
  const sectionsDone = cells.reduce((sum, cell) => sum + cell.complete, 0);
  const sectionsAll = cells.reduce((sum, cell) => sum + cell.total, 0);
  const headsNotIn = tower.neverSignedIn.filter((person) => person.role === "HOD").length;
  const officersWaiting = tower.officers.reduce((sum, officer) => sum + officer.waiting, 0);
  const graceChecked = tower.grace.reduce((sum, row) => sum + row.checked, 0);
  const gracePassed = tower.grace.reduce((sum, row) => sum + row.passed, 0);
  const sent = tower.agent.byStatus.SENT ?? 0;

  const needsYou: NeedsYou[] = [];
  if (hold.held) needsYou.push({ label: `The invitations are on hold, with ${plural(waitingInvites.length, "person", "people")} waiting`, href: "/users" });
  if (tower.askDap.overdue > 0) needsYou.push({ label: `${plural(tower.askDap.overdue, "DAP question")} waiting over a working day`, href: "/dap-questions" });
  if (counts.OVERDUE > 0) needsYou.push({ label: `${plural(counts.OVERDUE, "programme")} overdue`, href: "/control-tower" });
  if (tower.missedCheckpoints.length > 0) needsYou.push({ label: `${plural(tower.missedCheckpoints.length, "programme")} past a checkpoint`, href: "/control-tower" });

  const signals: Signal[] = [
    {
      key: "programmes",
      label: "Programmes",
      value: `${counts.ON_TRACK} / ${programmes}`,
      sub: `on track · ${counts.KEEP_AN_EYE} watch · ${counts.AT_RISK} at risk · ${counts.OVERDUE} overdue`,
      state: counts.OVERDUE > 0 ? "act" : counts.AT_RISK > 0 ? "watch" : "ok",
      href: "/control-tower",
    },
    {
      key: "drafting",
      label: "Drafting progress",
      value: sectionsAll ? `${Math.round((sectionsDone / sectionsAll) * 100)}%` : "–",
      sub: "of sections complete, every school",
      state: "info",
      href: "/control-tower",
    },
    {
      key: "share",
      label: "70/30 share",
      value: curriculum ? String(curriculum.underShare) : "–",
      sub: curriculum ? `of ${curriculum.measured} programmes are under 70% national (NUC)` : "No active cycle",
      state: curriculum && curriculum.underShare > 0 ? "watch" : "ok",
      href: "/submissions",
    },
    {
      key: "core",
      label: "National core",
      value: curriculum ? String(curriculum.missingCore) : "–",
      sub: "programmes still missing CCMAS core courses",
      state: curriculum && curriculum.missingCore > 0 ? "watch" : "ok",
      href: "/submissions",
    },
    {
      key: "siwes",
      label: "SIWES semester",
      value: curriculum ? String(curriculum.siwesToFix) : "–",
      sub: "programmes whose SIWES semester isn't set the Babcock way",
      state: curriculum && curriculum.siwesToFix > 0 ? "watch" : "ok",
      href: "/submissions",
    },
    {
      key: "innovation",
      label: "Innovation",
      value: curriculum && curriculum.babcockCourses ? `${Math.round((curriculum.withInnovation / curriculum.babcockCourses) * 100)}%` : "–",
      sub: curriculum ? `of ${curriculum.babcockCourses} Babcock courses state their innovation` : "No active cycle",
      state: "info",
      href: "/submissions",
    },
    {
      key: "policy",
      label: "New Academic Policy",
      value: String(policyCount()),
      sub: `suggestions · ${policyCount("SUGGESTED")} with Deans · ${policyCount("ENDORSED")} endorsed · ${policyCount("ACCEPTED")} accepted`,
      state: policyCount("ENDORSED") > 0 ? "watch" : "info",
      href: "/policy?tab=new",
    },
    {
      key: "engagement",
      label: "Engagement",
      value: String(headsNotIn),
      sub: `Heads never signed in · ${plural(tower.untouched.length, "draft")} untouched ${7}+ days`,
      state: headsNotIn > 0 || tower.untouched.length > 0 ? "watch" : "ok",
      href: "/control-tower",
    },
    {
      key: "checkpoints",
      label: "Checkpoints",
      value: String(tower.missedCheckpoints.length),
      sub: "programmes past a checkpoint",
      state: tower.missedCheckpoints.length > 0 ? "act" : "ok",
      href: "/control-tower",
    },
    {
      key: "desks",
      label: "DAP desks",
      value: String(officersWaiting),
      sub: `programmes waiting for ${plural(tower.officers.length, "officer")}`,
      state: tower.officers.some((officer) => officer.status === "OVERDUE") ? "act" : "info",
      href: "/vetting",
    },
    {
      key: "inbox",
      label: "Inbox",
      value: String(tower.askDap.open),
      sub: `open questions · ${tower.askDap.overdue} over a working day`,
      state: tower.askDap.overdue > 0 ? "act" : "ok",
      href: "/dap-questions",
    },
    {
      key: "grace",
      label: "Course descriptions",
      value: graceChecked ? `${Math.round((gracePassed / graceChecked) * 100)}%` : "–",
      sub: `GRACE pass rate, ${plural(graceChecked, "check")}`,
      state: "info",
      href: "/control-tower",
    },
    {
      key: "reminders",
      label: "Reminders",
      value: String(sent),
      sub: `sent in the last ${tower.agent.lastDays} days`,
      state: "info",
      href: "/agent",
    },
  ];
  return { cycle: tower.cycle, generatedAt: tower.generatedAt, phases: tower.phases, needsYou, signals };
}
