/**
 * System-wide changes, the Super Administrator's alone (DAP, December 3,
 * 2026): one change made in every open draft at once, always shown first as
 * a preview of exactly which drafts change and which are left alone, and why.
 *
 * - Bring General Education up to date: every draft gets the block courses it
 *   lacks for its levels (BU-GST 124 Innovating with AI outside computing),
 *   with any block course the Course Catalogue lacks added there first.
 * - Add a Course Catalogue course to drafts.
 * - Remove a course from drafts: the rows go to the Archive with their
 *   descriptions, where they can be restored.
 * - Reset chosen drafts to the starting point.
 * - Remove an archived test cycle for good, with its drafts.
 *
 * The drafts are those of cycles not archived and not declared complete,
 * narrowed to a school or department if asked. DAP's test records (Nursing
 * Science, Law and Economics, with deliberate defects) are left alone unless
 * included on purpose. Each draft changed is logged.
 *
 * Server only.
 */
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { ApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { siwesPlaceLabel, siwesSemesterFor } from "@/lib/checks/national-share";
import { GENERAL_EDUCATION_BLOCK, generalEducationBlockFor, programmeLevels, siwesLevelFor } from "@/lib/courses/general-education";
import { applyCourseStructure, loadRegistryCourses, planCourseStructure, seedRegistryDescriptions } from "@/lib/courses/course-structure";
import { placeGeneralEducationAroundSiwes } from "@/lib/courses/siwes-placement";
import { siwesRowRefusal } from "@/lib/courses/siwes-guard";
import { applyCourseRowDelete, planCourseRowDelete } from "@/lib/courses/delete-course-rows";
import { titleKey, uniqueTitle } from "@/lib/courses/unique-title";
import { formatCourseCode } from "@/lib/validation/name-format";
import { baselineFor, carryPlan } from "@/lib/bulletin/baseline";

export class SystemChangeError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
  }
}

/** DAP's test records: their deliberate defects stay. */
export const TEST_RECORD_PROGRAMMES = ["Nursing Science", "Law", "Economics"];
const isTestRecord = (name: string) => TEST_RECORD_PROGRAMMES.some((item) => item.toLowerCase() === name.trim().toLowerCase());

export type DraftFilter = { schoolId?: string | null; departmentId?: string | null; includeTestRecords?: boolean };

export function readFilter(input: Record<string, unknown>): DraftFilter {
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  return { schoolId: text(input.schoolId), departmentId: text(input.departmentId), includeTestRecords: input.includeTestRecords === true };
}

const DRAFT_SELECT = {
  id: true,
  status: true,
  programmeId: true,
  offersSiwes: true,
  programme: {
    select: {
      name: true,
      code: true,
      duration: true,
      computing: true,
      department: { select: { name: true, school: { select: { name: true } } } },
    },
  },
  courses: { select: { id: true, code: true, title: true, level: true, semester: true, masterCourseId: true } },
} satisfies Prisma.SubmissionSelect;

type Draft = Prisma.SubmissionGetPayload<{ select: typeof DRAFT_SELECT }>;

/** Open drafts the change may reach, and the test records left out. */
async function targetDrafts(filter: DraftFilter): Promise<{ drafts: Draft[]; leftAlone: string[] }> {
  const rows = await prisma.submission.findMany({
    where: {
      cycle: { archivedAt: null, completedAt: null },
      programme: {
        ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
        ...(filter.schoolId ? { department: { schoolId: filter.schoolId } } : {}),
      },
    },
    select: DRAFT_SELECT,
    orderBy: [{ programme: { name: "asc" } }],
  });
  const leftAlone = filter.includeTestRecords ? [] : rows.filter((row) => isTestRecord(row.programme.name)).map((row) => row.programme.name);
  return { drafts: filter.includeTestRecords ? rows : rows.filter((row) => !isTestRecord(row.programme.name)), leftAlone };
}

export type PreviewRow = { draftId: string; programme: string; school: string; detail: string };
export type Preview = {
  /** Drafts that change, with what changes in each. */
  change: PreviewRow[];
  /** Drafts left as they are, with why. */
  unchanged: PreviewRow[];
  /** Test records left alone. */
  leftAlone: string[];
  /** Other changes the step makes (the Course Catalogue, for instance). */
  notes: string[];
};

const row = (draft: Draft, detail: string): PreviewRow => ({
  draftId: draft.id,
  programme: draft.programme.name,
  school: draft.programme.department.school.name,
  detail,
});

// ---------------------------------------------------------------------------
// General Education

function missingBlock(draft: Draft) {
  const levels = programmeLevels(draft.programme.duration, draft.courses.map((course) => course.level));
  const siwesLevel = siwesLevelFor(draft.programme.duration, draft.courses, draft.offersSiwes);
  const block = generalEducationBlockFor(levels, siwesLevel, { computing: draft.programme.computing });
  const have = new Set(draft.courses.map((course) => course.code));
  return { levels, siwesLevel, missing: block.filter((course) => !have.has(course.code)) };
}

/** Block courses the Course Catalogue doesn't hold yet. */
async function catalogueGaps(codes: string[]) {
  const present = new Set((await prisma.masterCourse.findMany({ where: { code: { in: codes } }, select: { code: true } })).map((course) => course.code));
  return GENERAL_EDUCATION_BLOCK.filter((course) => codes.includes(course.code) && !present.has(course.code));
}

/** Computing programmes not yet marked, in schools named for computing. */
export async function unmarkedComputingProgrammes() {
  return prisma.programme.findMany({
    where: { computing: false, department: { school: { name: { contains: "Computing", mode: "insensitive" } } } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function previewGeneralEducation(filter: DraftFilter): Promise<Preview & { computing: string[]; unmarkedComputing: string[] }> {
  const { drafts, leftAlone } = await targetDrafts(filter);
  const change: PreviewRow[] = [];
  const unchanged: PreviewRow[] = [];
  const wanted = new Set<string>();
  for (const draft of drafts) {
    const { missing } = missingBlock(draft);
    if (missing.length === 0) unchanged.push(row(draft, "Has every General Education course for its levels"));
    else {
      missing.forEach((course) => wanted.add(course.code));
      change.push(row(draft, `Adds ${missing.map((course) => `${course.code} ${course.title}`).join(", ")}`));
    }
  }
  const gaps = await catalogueGaps([...wanted]);
  const computing = drafts.filter((draft) => draft.programme.computing).map((draft) => draft.programme.name);
  return {
    change,
    unchanged,
    leftAlone,
    notes: gaps.map((course) => `Adds ${course.code} ${course.title} to the Course Catalogue (General Education, ${course.units} units).`),
    computing,
    unmarkedComputing: (await unmarkedComputingProgrammes()).map((programme) => programme.name),
  };
}

export async function applyGeneralEducation(user: ApiUser, filter: DraftFilter): Promise<{ drafts: number; courses: number }> {
  const { drafts } = await targetDrafts(filter);
  const plans = drafts.map((draft) => ({ draft, ...missingBlock(draft) })).filter((plan) => plan.missing.length > 0);
  const wanted = [...new Set(plans.flatMap((plan) => plan.missing.map((course) => course.code)))];
  for (const course of await catalogueGaps(wanted)) {
    await prisma.masterCourse.create({
      data: {
        code: course.code,
        title: course.title,
        units: course.units,
        level: course.level,
        semester: course.semester,
        type: course.code.startsWith("BU-") ? "GST_BU" : "GST_NUC",
        ownership: "INSTITUTIONAL",
        discoverable: true,
        curriculumSource: course.code.startsWith("BU-") ? "Babcock University" : "CCMAS 2023",
      },
    });
    await recordActivity({
      actorId: user.id,
      action: "MASTER_COURSE_CREATED",
      entityType: "MASTER_COURSE",
      description: `Added ${course.code} ${course.title} to the Course Catalogue (General Education) for a system-wide change.`,
    });
  }
  const registry = await loadRegistryCourses(prisma, wanted);
  let courses = 0;
  let changed = 0;
  for (const plan of plans) {
    const structure = planCourseStructure({
      levels: plan.levels,
      rows: [],
      registry,
      existing: plan.draft.courses,
      siwesLevel: plan.siwesLevel,
      computing: plan.draft.programme.computing,
    });
    const codes = new Set(plan.missing.map((course) => course.code));
    structure.courses = structure.courses.filter((course) => codes.has(course.code));
    const result = await applyCourseStructure(prisma, { id: plan.draft.id, programmeId: plan.draft.programmeId }, structure);
    await placeGeneralEducationAroundSiwes(prisma, plan.draft.id);
    if (result.added === 0) continue;
    changed += 1;
    courses += result.added;
    await recordActivity({
      actorId: user.id,
      action: "SYSTEM_CHANGE_APPLIED",
      entityType: "SUBMISSION",
      entityId: plan.draft.id,
      description: `System-wide change: added the General Education course${result.added === 1 ? "" : "s"} ${structure.courses.map((course) => course.code).join(", ")} to ${plan.draft.programme.name}.`,
    });
  }
  return { drafts: changed, courses };
}

/** Marks the School of Computing's programmes as computing (no AI course). */
export async function markComputingProgrammes(user: ApiUser): Promise<{ marked: string[] }> {
  const programmes = await unmarkedComputingProgrammes();
  if (programmes.length === 0) return { marked: [] };
  await prisma.programme.updateMany({ where: { id: { in: programmes.map((programme) => programme.id) } }, data: { computing: true } });
  for (const programme of programmes) {
    await recordActivity({
      actorId: user.id,
      action: "PROGRAMME_UPDATED",
      entityType: "PROGRAMME",
      entityId: programme.id,
      description: `Marked ${programme.name} as a computing programme: its students don't take BU-GST 124 Innovating with AI.`,
    });
  }
  return { marked: programmes.map((programme) => programme.name) };
}

// ---------------------------------------------------------------------------
// Add a Course Catalogue course

export type AddInput = { masterCourseId: string; level: number; semester: number | null; status: "CORE" | "ELECTIVE" };

export async function readAddInput(input: Record<string, unknown>): Promise<AddInput & { master: { id: string; code: string; title: string; units: number } }> {
  const id = typeof input.masterCourseId === "string" ? input.masterCourseId : "";
  const master = id ? await prisma.masterCourse.findUnique({ where: { id }, select: { id: true, code: true, title: true, units: true, level: true, semester: true } }) : null;
  if (!master) throw new SystemChangeError("Choose a course from the Course Catalogue.");
  const level = input.level === undefined || input.level === null || input.level === "" ? master.level : Number(input.level);
  if (![100, 200, 300, 400, 500, 600].includes(level)) throw new SystemChangeError("Choose a level from 100 to 600.");
  const semester = input.semester === undefined ? master.semester : input.semester === null || input.semester === "" ? null : Number(input.semester);
  if (semester !== null && semester !== 1 && semester !== 2) throw new SystemChangeError("Choose the first or second semester, or none for a sessional course.");
  const status = input.status === "ELECTIVE" ? "ELECTIVE" : "CORE";
  return { masterCourseId: master.id, level, semester, status, master };
}

function addOutcome(draft: Draft, add: AddInput & { master: { code: string; title: string } }): string | null {
  if (draft.courses.some((course) => course.code === add.master.code)) return "Has it already";
  if (add.level > (draft.programme.duration ?? 4) * 100 && !draft.courses.some((course) => course.level === add.level)) {
    return `Doesn't run ${add.level} level`;
  }
  const refusal = siwesRowRefusal(
    { code: add.master.code, title: add.master.title, level: add.level, semester: add.semester },
    draft.offersSiwes,
    draft.programme.duration,
  );
  if (refusal) {
    const place = siwesSemesterFor(draft.programme.duration);
    return `Its SIWES semester (${place ? siwesPlaceLabel(place) : "that semester"}) takes SIWES alone`;
  }
  return null;
}

export async function previewAdd(filter: DraftFilter, input: Record<string, unknown>): Promise<Preview> {
  const add = await readAddInput(input);
  const { drafts, leftAlone } = await targetDrafts(filter);
  const change: PreviewRow[] = [];
  const unchanged: PreviewRow[] = [];
  const where = `${add.level} level, ${add.semester === 1 ? "first semester" : add.semester === 2 ? "second semester" : "sessional"}, ${add.status === "CORE" ? "compulsory" : "elective"}`;
  for (const draft of drafts) {
    const outcome = addOutcome(draft, add);
    if (outcome) unchanged.push(row(draft, outcome));
    else change.push(row(draft, `Adds ${add.master.code} ${add.master.title} (${where})`));
  }
  return { change, unchanged, leftAlone, notes: [] };
}

export async function applyAdd(user: ApiUser, filter: DraftFilter, input: Record<string, unknown>): Promise<{ drafts: number }> {
  const add = await readAddInput(input);
  const { drafts } = await targetDrafts(filter);
  let changed = 0;
  for (const draft of drafts) {
    if (addOutcome(draft, add)) continue;
    const taken = new Set(draft.courses.map((course) => titleKey(course.title)));
    const title = uniqueTitle(add.master.title, add.master.code, taken);
    await prisma.course.create({
      data: {
        submissionId: draft.id,
        code: add.master.code,
        title,
        units: add.master.units,
        level: add.level,
        semester: add.semester,
        status: add.status,
        masterCourseId: add.master.id,
      },
    });
    await prisma.programmeCourse.createMany({ data: [{ programmeId: draft.programmeId, courseId: add.master.id, isCore: add.status === "CORE" }], skipDuplicates: true });
    await seedRegistryDescriptions(prisma, { id: draft.id, programmeId: draft.programmeId });
    changed += 1;
    await recordActivity({
      actorId: user.id,
      action: "SYSTEM_CHANGE_APPLIED",
      entityType: "SUBMISSION",
      entityId: draft.id,
      description: `System-wide change: added ${add.master.code} ${add.master.title} to ${draft.programme.name} (${add.level} level).`,
    });
  }
  return { drafts: changed };
}

// ---------------------------------------------------------------------------
// Remove a course

function readCode(input: Record<string, unknown>): string {
  const code = typeof input.code === "string" ? formatCourseCode(input.code.trim()) : "";
  if (!code) throw new SystemChangeError("Give the course code to remove, for example BU-GST 124.");
  return code;
}

export async function previewRemove(filter: DraftFilter, input: Record<string, unknown>): Promise<Preview> {
  const code = readCode(input);
  const { drafts, leftAlone } = await targetDrafts(filter);
  const change: PreviewRow[] = [];
  const unchanged: PreviewRow[] = [];
  for (const draft of drafts) {
    const course = draft.courses.find((item) => item.code === code);
    if (course) change.push(row(draft, `Removes ${course.code} ${course.title} (${course.level} level) to the Archive`));
    else unchanged.push(row(draft, "Doesn't have it"));
  }
  const block = GENERAL_EDUCATION_BLOCK.some((course) => course.code === code);
  return {
    change,
    unchanged,
    leftAlone,
    notes: block
      ? [`${code} is in the General Education block: until the block changes, the readiness check asks for it again and Bring General Education up to date puts it back.`]
      : [],
  };
}

export async function applyRemove(user: ApiUser, filter: DraftFilter, input: Record<string, unknown>): Promise<{ drafts: number; skipped: string[] }> {
  const code = readCode(input);
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) throw new SystemChangeError("Say why the course goes, in 10 to 500 characters; it is kept with each draft's record.");
  const { drafts } = await targetDrafts(filter);
  let changed = 0;
  const skipped: string[] = [];
  for (const draft of drafts) {
    const course = draft.courses.find((item) => item.code === code);
    if (!course) continue;
    const planned = await planCourseRowDelete(user, [course.id], draft.id);
    if (!planned.ok) {
      skipped.push(draft.programme.name);
      continue;
    }
    await applyCourseRowDelete(planned.plan, user.id, `System-wide removal: ${reason}`);
    changed += 1;
  }
  await recordActivity({
    actorId: user.id,
    action: "SYSTEM_CHANGE_APPLIED",
    entityType: "SYSTEM",
    entityId: null,
    description: `System-wide change: removed ${code} from ${changed} draft${changed === 1 ? "" : "s"} to the Archive: ${reason}`,
  });
  return { drafts: changed, skipped };
}

// ---------------------------------------------------------------------------
// Reset drafts to the starting point (DAP, December 3, 2026)
//
// The draft keeps its place (same id, cycle and programme). Its course rows go
// to the Archive, where each can be restored into it; its texts and the rest
// of the draft's work (comments, accepted checks, elective groups, SIWES
// answer, Ask DAP threads, DAP's vetting marks and observations, sign-offs,
// snapshots) are cleared, with the texts and the course list kept in the
// Activity Log record; then it is pre-filled again exactly as a new draft is:
// General Education and the Course Catalogue's courses for the programme, with
// the 2023-2027 texts carried in for the Head to review (task E2).
// Only drafts still at Departmental Drafting are reset.

export function readProgrammeIds(input: Record<string, unknown>): string[] {
  const ids = Array.isArray(input.programmeIds) ? input.programmeIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0) : [];
  if (ids.length === 0) throw new SystemChangeError("Choose the programmes whose drafts go back to the starting point.");
  if (ids.length > 20) throw new SystemChangeError("Reset at most 20 drafts at a time.");
  return [...new Set(ids)];
}

async function resetTargets(programmeIds: string[]) {
  return prisma.submission.findMany({
    where: { programmeId: { in: programmeIds }, cycle: { archivedAt: null, completedAt: null } },
    select: {
      id: true,
      status: true,
      currentPhase: true,
      programmeId: true,
      programme: { select: { name: true, code: true, department: { select: { school: { select: { name: true } } } } } },
      content: true,
      _count: {
        select: {
          courses: true,
          comments: true,
          checkAcceptances: true,
          electiveGroups: true,
          dapQuestions: true,
          dapObservations: true,
          vettingMarks: true,
          signOffs: true,
        },
      },
    },
    orderBy: { programme: { name: "asc" } },
  });
}

type ResetTarget = Awaited<ReturnType<typeof resetTargets>>[number];

const atDrafting = (draft: ResetTarget) => draft.currentPhase === 1 && (draft.status === "DRAFT" || draft.status === "CORRECTIONS_REQUIRED");

/** Texts a Head writes, by their place in the draft's content. */
function filledTexts(content: ResetTarget["content"]): number {
  if (!content) return 0;
  return Object.entries(content).filter(([key, value]) => {
    if (["id", "submissionId", "createdAt", "updatedAt"].includes(key)) return false;
    if (typeof value === "string") return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (value && typeof value === "object") return Object.keys(value).length > 0;
    return typeof value === "number" || value === true;
  }).length;
}

function footprint(draft: ResetTarget): string {
  const parts = [
    `${draft._count.courses} course row${draft._count.courses === 1 ? "" : "s"} to the Archive`,
    `${filledTexts(draft.content)} filled part${filledTexts(draft.content) === 1 ? "" : "s"} of the texts`,
  ];
  const others: [number, string][] = [
    [draft._count.comments, "comment"],
    [draft._count.checkAcceptances, "accepted check"],
    [draft._count.electiveGroups, "elective group"],
    [draft._count.dapQuestions, "Ask DAP thread"],
    [draft._count.dapObservations + draft._count.vettingMarks, "vetting note"],
    [draft._count.signOffs, "sign-off"],
  ];
  for (const [count, noun] of others) if (count > 0) parts.push(`${count} ${noun}${count === 1 ? "" : "s"}`);
  return `Clears ${parts.join(", ")}; then pre-filled again from the Course Catalogue, General Education and the 2023-2027 texts`;
}

export async function previewReset(input: Record<string, unknown>): Promise<Preview> {
  const programmeIds = readProgrammeIds(input);
  const drafts = await resetTargets(programmeIds);
  const change: PreviewRow[] = [];
  const unchanged: PreviewRow[] = [];
  const row = (draft: ResetTarget, detail: string): PreviewRow => ({
    draftId: draft.id,
    programme: draft.programme.name,
    school: draft.programme.department.school.name,
    detail,
  });
  for (const draft of drafts) {
    if (!atDrafting(draft)) unchanged.push(row(draft, "Past Departmental Drafting: left as it is"));
    else change.push(row(draft, footprint(draft)));
  }
  return {
    change,
    unchanged,
    leftAlone: [],
    notes: ["Each course row can be restored from the Archive into its draft; the texts and the course list are kept in the Activity Log record of the reset."],
  };
}

export async function applyReset(user: ApiUser, input: Record<string, unknown>): Promise<{ drafts: number; skipped: string[] }> {
  const programmeIds = readProgrammeIds(input);
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) throw new SystemChangeError("Say why the drafts go back to the starting point, in 10 to 500 characters.");
  const { preloadRegistryCoursesForSubmission } = await import("@/lib/courses/gst-pool");
  const drafts = await resetTargets(programmeIds);
  const skipped: string[] = [];
  let reset = 0;
  for (const draft of drafts) {
    if (!atDrafting(draft)) {
      skipped.push(draft.programme.name);
      continue;
    }
    const courses = await prisma.course.findMany({
      where: { submissionId: draft.id },
      select: { id: true, code: true, title: true, units: true, level: true, semester: true, status: true },
      orderBy: [{ level: "asc" }, { semester: "asc" }, { code: "asc" }],
    });
    // 1. The course rows, to the Archive, in batches the delete allows.
    for (let start = 0; start < courses.length; start += 300) {
      const batch = courses.slice(start, start + 300).map((course) => course.id);
      const planned = await planCourseRowDelete(user, batch, draft.id);
      if (!planned.ok) throw new SystemChangeError(`${draft.programme.name}'s course rows couldn't be archived.`, 409);
      await applyCourseRowDelete(planned.plan, user.id, `Reset to the starting point: ${reason}`);
    }
    // 2. Everything else in the draft, with the texts kept in the record.
    await prisma.$transaction(async (tx) => {
      const where = { submissionId: draft.id };
      await tx.comment.deleteMany({ where });
      await tx.checkAcceptance.deleteMany({ where });
      await tx.electiveGroup.deleteMany({ where });
      await tx.courseListConfirmation.deleteMany({ where });
      await tx.courseChangeRequest.deleteMany({ where });
      await tx.dapQuestion.deleteMany({ where });
      await tx.dapObservation.deleteMany({ where });
      await tx.vettingMark.deleteMany({ where });
      await tx.vettingReview.deleteMany({ where });
      await tx.programmeSignOff.deleteMany({ where });
      await tx.submissionSnapshot.deleteMany({ where });
      await tx.submissionContent.deleteMany({ where });
      // The 2023-2027 texts, carried in for the Head to review, as every draft started (task E2).
      const baseline = baselineFor(draft.programme.code);
      const carry = baseline ? carryPlan(baseline, null) : { patch: {}, carried: [] as string[] };
      await tx.submissionContent.create({
        data: {
          sectionA: {},
          sectionB: {},
          sectionC: {},
          sectionD: {},
          sectionE: {},
          sectionF: {},
          sectionG: {},
          sectionH: {},
          ...carry.patch,
          ...(carry.carried.length > 0 && { carriedFields: carry.carried }),
          submissionId: draft.id,
        } as Prisma.SubmissionContentUncheckedCreateInput,
      });
      await tx.submission.update({
        where: { id: draft.id },
        data: { offersSiwes: null, offersSiwesAt: null, offersSiwesById: null, dismissedRegistryCourseIds: [] },
      });
      await recordActivity(
        {
          actorId: user.id,
          action: "DRAFT_RESET",
          entityType: "SUBMISSION",
          entityId: draft.id,
          description: `Reset ${draft.programme.name}'s draft to the starting point: ${reason}`,
          metadata: {
            reason,
            content: JSON.parse(JSON.stringify(draft.content ?? null)),
            courses: courses.map(({ id: _id, ...course }) => course),
            cleared: draft._count,
          },
        },
        tx,
      );
    });
    // 3. Pre-filled again, as a new draft is.
    await preloadRegistryCoursesForSubmission(draft.id);
    reset += 1;
  }
  return { drafts: reset, skipped };
}

// ---------------------------------------------------------------------------
// Remove a test cycle (DAP, December 3, 2026)
//
// A review cycle marked as a test and already archived is removed for good:
// every draft in it with everything under each draft (course rows, texts,
// comments, sign-offs and the workflow ledger), the course rows from those
// drafts held in the Archive, and the Activity Log entries about the cycle,
// its drafts and their rows. One Activity Log entry records the removal and
// keeps a copy of those entries. Only a database backup brings it back. Once
// it is gone, accounts whose only work was in it can be deleted on People and
// access. Open cycles, and cycles not marked as tests, are refused.

export type TestCycleSummary = {
  id: string;
  name: string;
  archivedAt: string | null;
  drafts: number;
  byStatus: Record<string, number>;
  programmes: string[];
  courses: number;
  comments: number;
  ledger: number;
  logEntries: number;
  archivedRows: number;
  /** Everyone whose work is in it: comments, workflow steps and log entries. */
  people: string[];
};

const personName = (person: { firstName: string; lastName: string } | null) => (person ? `${person.firstName} ${person.lastName}`.trim() : null);

async function testCycleFootprint(cycleId: string) {
  const drafts = await prisma.submission.findMany({
    where: { cycleId },
    select: { id: true, status: true, programme: { select: { name: true } } },
    orderBy: { programme: { name: "asc" } },
  });
  const draftIds = drafts.map((draft) => draft.id);
  const courseIds = draftIds.length
    ? (await prisma.course.findMany({ where: { submissionId: { in: draftIds } }, select: { id: true } })).map((course) => course.id)
    : [];
  const [comments, ledger, log, archivedRows] = await Promise.all([
    prisma.comment.findMany({ where: { submissionId: { in: draftIds } }, select: { author: { select: { firstName: true, lastName: true } } } }),
    prisma.phaseTransition.findMany({ where: { submissionId: { in: draftIds } }, select: { performedBy: { select: { firstName: true, lastName: true } } } }),
    prisma.activityLog.findMany({
      where: { entityId: { in: [cycleId, ...draftIds, ...courseIds] } },
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        description: true,
        createdAt: true,
        actor: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    draftIds.length
      ? prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "archived_records" WHERE "entityType" = 'COURSE_ROW' AND "data"->>'submissionId' = ANY(${draftIds}::text[])`
      : Promise.resolve([] as { id: string }[]),
  ]);
  const people = new Set<string>();
  for (const name of [
    ...comments.map((comment) => personName(comment.author)),
    ...ledger.map((step) => personName(step.performedBy)),
    ...log.map((entry) => personName(entry.actor)),
  ]) {
    if (name) people.add(name);
  }
  return { drafts, courseCount: courseIds.length, comments: comments.length, ledger: ledger.length, log, archivedRowIds: archivedRows.map((row) => row.id), people: [...people].sort() };
}

function summarise(cycle: { id: string; name: string; archivedAt: Date | null }, footprint: Awaited<ReturnType<typeof testCycleFootprint>>): TestCycleSummary {
  return {
    id: cycle.id,
    name: cycle.name,
    archivedAt: cycle.archivedAt ? cycle.archivedAt.toISOString() : null,
    drafts: footprint.drafts.length,
    byStatus: footprint.drafts.reduce<Record<string, number>>((counts, draft) => {
      counts[draft.status] = (counts[draft.status] ?? 0) + 1;
      return counts;
    }, {}),
    programmes: footprint.drafts.map((draft) => draft.programme.name),
    courses: footprint.courseCount,
    comments: footprint.comments,
    ledger: footprint.ledger,
    logEntries: footprint.log.length,
    archivedRows: footprint.archivedRowIds.length,
    people: footprint.people,
  };
}

/** Archived test cycles, each with what removing it takes away. */
export async function previewTestCycles(): Promise<{ cycles: TestCycleSummary[] }> {
  const cycles = await prisma.reviewCycle.findMany({
    where: { isTest: true, archivedAt: { not: null } },
    select: { id: true, name: true, archivedAt: true },
    orderBy: { startedAt: "asc" },
  });
  const summaries: TestCycleSummary[] = [];
  for (const cycle of cycles) summaries.push(summarise(cycle, await testCycleFootprint(cycle.id)));
  return { cycles: summaries };
}

export async function applyRemoveTestCycle(user: ApiUser, input: Record<string, unknown>): Promise<TestCycleSummary> {
  const cycleId = typeof input.cycleId === "string" ? input.cycleId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) throw new SystemChangeError("Say why the test cycle goes, in 10 to 500 characters.");
  const cycle = cycleId
    ? await prisma.reviewCycle.findUnique({ where: { id: cycleId }, select: { id: true, name: true, isTest: true, isActive: true, archivedAt: true, startedAt: true, closedAt: true } })
    : null;
  if (!cycle) throw new SystemChangeError("That review cycle wasn't found.", 404);
  if (!cycle.isTest || !cycle.archivedAt || cycle.isActive) {
    throw new SystemChangeError("Only a review cycle marked as a test and already archived can be removed this way.", 409);
  }
  const footprint = await testCycleFootprint(cycle.id);
  const summary = summarise(cycle, footprint);
  await prisma.$transaction(
    async (tx) => {
      // The workflow ledger refuses deletes; removing a test cycle is a
      // deliberate repair (prisma/migrations/20261105140100_ledger_guards).
      await tx.$executeRaw`SET LOCAL app.ledger_maintenance = 'on'`;
      if (footprint.archivedRowIds.length) await tx.archivedRecord.deleteMany({ where: { id: { in: footprint.archivedRowIds } } });
      if (footprint.log.length) await tx.activityLog.deleteMany({ where: { id: { in: footprint.log.map((entry) => entry.id) } } });
      await tx.submission.deleteMany({ where: { cycleId: cycle.id } });
      await tx.reviewCycle.delete({ where: { id: cycle.id } });
      await recordActivity(
        {
          actorId: user.id,
          action: "TEST_CYCLE_REMOVED",
          entityType: "REVIEW_CYCLE",
          entityId: cycle.id,
          description: `Removed the test cycle ${cycle.name} with its ${summary.drafts} draft${summary.drafts === 1 ? "" : "s"}: ${reason}`,
          metadata: {
            reason,
            cycle: { name: cycle.name, startedAt: cycle.startedAt.toISOString(), closedAt: cycle.closedAt?.toISOString() ?? null, archivedAt: summary.archivedAt },
            drafts: footprint.drafts.map((draft) => ({ programme: draft.programme.name, status: draft.status })),
            removed: {
              courses: summary.courses,
              comments: summary.comments,
              ledger: summary.ledger,
              logEntries: summary.logEntries,
              archivedRows: summary.archivedRows,
            },
            people: summary.people,
            // The log entries removed with it, kept here as they were.
            log: footprint.log.map((entry) => ({
              action: entry.action,
              entityType: entry.entityType,
              entityId: entry.entityId,
              description: entry.description,
              by: personName(entry.actor),
              at: entry.createdAt.toISOString(),
            })),
          },
        },
        tx,
      );
    },
    { maxWait: 10_000, timeout: 55_000 },
  );
  return summary;
}
