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
