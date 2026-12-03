import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// System-wide changes (DAP, December 3, 2026): the Super Administrator's
// previewed changes to every open draft. Uses its own ids (zsc-...).
const state = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => {
  const access = () => (state.userId ? { userId: state.userId, sessionId: `session-${state.userId}`, mfa: "verified" } : null);
  return {
    auth: async () => (state.userId ? { user: { id: state.userId } } : null),
    getSessionAccess: async () => access(),
    getSessionUserId: async () => access()?.userId ?? null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    handlers: {},
  };
});
import prisma from "@/lib/prisma";
import { POST as change } from "@/app/api/system-changes/route";
import { AI_COURSE, GENERAL_EDUCATION_BLOCK } from "@/lib/courses/general-education";

const ids = {
  computingSchool: "zsc-computing",
  otherSchool: "zsc-other",
  computingDept: "zsc-cdept",
  otherDept: "zsc-odept",
  computingProgramme: "zsc-cprog",
  plainProgramme: "zsc-pprog",
  lawProgramme: "zsc-lprog",
  officer: "zsc-officer",
  super: "zsc-super",
  cycle: "zsc-cycle",
  computingDraft: "zsc-cdraft",
  plainDraft: "zsc-pdraft",
  lawDraft: "zsc-ldraft",
  master: "zsc-master",
};
const users = [ids.officer, ids.super];
const drafts = [ids.computingDraft, ids.plainDraft, ids.lawDraft];
let aiCourseExisted = false;
/** Block courses the Course Catalogue held before; the rest are this test's to remove. */
let blockCodesBefore = new Set<string>();
let markedElsewhere: string[] = [];
const as = (userId: string) => {
  state.userId = userId;
};
const post = async (body: Record<string, unknown>) => {
  const response = await change(new Request("http://localhost/api/system-changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { actorId: { in: users } } });
  await prisma.archivedRecord.deleteMany({ where: { archivedById: { in: users } } }).catch(() => undefined);
  await prisma.course.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.submission.deleteMany({ where: { id: { in: drafts } } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programmeCourse.deleteMany({ where: { programmeId: { in: [ids.computingProgramme, ids.plainProgramme, ids.lawProgramme] } } });
  await prisma.programme.deleteMany({ where: { id: { in: [ids.computingProgramme, ids.plainProgramme, ids.lawProgramme] } } });
  await prisma.masterCourse.deleteMany({ where: { id: ids.master } });
  if (!aiCourseExisted) await prisma.masterCourse.deleteMany({ where: { code: AI_COURSE.code } });
  const added = GENERAL_EDUCATION_BLOCK.map((course) => course.code).filter((code) => !blockCodesBefore.has(code));
  if (added.length) {
    await prisma.programmeCourse.deleteMany({ where: { course: { code: { in: added } } } });
    await prisma.masterCourse.deleteMany({ where: { code: { in: added } } });
  }
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: { in: [ids.computingDept, ids.otherDept] } } });
  await prisma.school.deleteMany({ where: { id: { in: [ids.computingSchool, ids.otherSchool] } } });
}

beforeAll(async () => {
  aiCourseExisted = Boolean(await prisma.masterCourse.findUnique({ where: { code: AI_COURSE.code } }));
  blockCodesBefore = new Set(
    (await prisma.masterCourse.findMany({ where: { code: { in: GENERAL_EDUCATION_BLOCK.map((course) => course.code) } }, select: { code: true } })).map((course) => course.code),
  );
  await cleanUp();
  await prisma.school.createMany({
    data: [
      { id: ids.computingSchool, code: "ZSCC", name: "Zsc School of Computing" },
      { id: ids.otherSchool, code: "ZSCO", name: "Zsc School of Everything Else" },
    ],
  });
  await prisma.department.createMany({
    data: [
      { id: ids.computingDept, code: "ZSCC-A", name: "Department of Zsc Computing", schoolId: ids.computingSchool },
      { id: ids.otherDept, code: "ZSCO-A", name: "Department of Zsc Things", schoolId: ids.otherSchool },
    ],
  });
  await prisma.programme.createMany({
    data: [
      { id: ids.computingProgramme, code: "ZSCC-A-CS", name: "Zsc Computer Science", departmentId: ids.computingDept, duration: 4 },
      { id: ids.plainProgramme, code: "ZSCO-A-PS", name: "Zsc Plain Studies", departmentId: ids.otherDept, duration: 4 },
      { id: ids.lawProgramme, code: "ZSCO-A-LAW", name: "Law", departmentId: ids.otherDept, duration: 4 },
    ],
  });
  await prisma.user.createMany({
    data: [
      { id: ids.officer, email: "zsc-officer@babcock.edu.ng", firstName: "Zsc", lastName: "Officer", role: "ADMIN" },
      { id: ids.super, email: "zsc-super@babcock.edu.ng", firstName: "Zsc", lastName: "Super", role: "SUPER_ADMIN" },
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })),
  });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "Zsc cycle", createdById: ids.super } });
  await prisma.submission.createMany({
    data: [
      { id: ids.computingDraft, title: "Zsc CS", programmeId: ids.computingProgramme, cycleId: ids.cycle, createdById: ids.super },
      { id: ids.plainDraft, title: "Zsc Plain", programmeId: ids.plainProgramme, cycleId: ids.cycle, createdById: ids.super },
      { id: ids.lawDraft, title: "Zsc Law", programmeId: ids.lawProgramme, cycleId: ids.cycle, createdById: ids.super },
    ],
  });
  await prisma.masterCourse.create({ data: { id: ids.master, code: "ZSC 201", title: "Zsc Shared Methods", units: 2, level: 200, semester: 1 } });
});

afterAll(async () => {
  if (markedElsewhere.length) await prisma.programme.updateMany({ where: { id: { in: markedElsewhere } }, data: { computing: false } });
  await cleanUp();
  state.userId = null;
});

beforeEach(() => {
  state.userId = null;
});

describe("System-wide changes", () => {
  it("are the Super Administrator's alone", async () => {
    as(ids.officer);
    expect((await post({ action: "GE_PREVIEW" })).status).toBe(403);
  });

  it("previews General Education, offers to mark the School of Computing, then adds the AI course outside computing only", async () => {
    as(ids.super);
    const before = await post({ action: "GE_PREVIEW", schoolId: ids.computingSchool });
    expect(before.body.unmarkedComputing).toContain("Zsc Computer Science");
    const unmarked = await prisma.programme.findMany({ where: { computing: false, department: { school: { name: { contains: "Computing", mode: "insensitive" } } } }, select: { id: true } });
    markedElsewhere = unmarked.map((programme) => programme.id).filter((id) => id !== ids.computingProgramme);
    expect((await post({ action: "MARK_COMPUTING" })).body.marked).toContain("Zsc Computer Science");

    const preview = await post({ action: "GE_PREVIEW", schoolId: ids.otherSchool });
    expect(preview.body.leftAlone).toEqual(["Law"]);
    expect(preview.body.change.map((row: { programme: string }) => row.programme)).toEqual(["Zsc Plain Studies"]);
    expect(preview.body.change[0].detail).toContain(`${AI_COURSE.code} ${AI_COURSE.title}`);
    if (!aiCourseExisted) expect(preview.body.notes.join(" ")).toContain(`Adds ${AI_COURSE.code} ${AI_COURSE.title} to the Course Catalogue`);

    const applied = await post({ action: "GE_APPLY", schoolId: ids.otherSchool });
    expect(applied.status).toBe(200);
    expect(applied.body.drafts).toBe(1);
    const ai = await prisma.course.findFirst({ where: { submissionId: ids.plainDraft, code: AI_COURSE.code } });
    expect(ai).toMatchObject({ level: 100, semester: 2, units: 2, title: AI_COURSE.title });
    expect(ai?.masterCourseId).toBeTruthy();
    expect(await prisma.course.count({ where: { submissionId: ids.lawDraft } })).toBe(0);
    expect((await post({ action: "GE_PREVIEW", schoolId: ids.otherSchool })).body.change).toEqual([]);

    await post({ action: "GE_APPLY", schoolId: ids.computingSchool });
    expect(await prisma.course.count({ where: { submissionId: ids.computingDraft } })).toBeGreaterThan(20);
    expect(await prisma.course.count({ where: { submissionId: ids.computingDraft, code: AI_COURSE.code } })).toBe(0);
  });

  it("adds a Course Catalogue course to drafts, once", async () => {
    as(ids.super);
    const preview = await post({ action: "ADD_PREVIEW", schoolId: ids.otherSchool, masterCourseId: ids.master });
    expect(preview.body.change.map((row: { programme: string }) => row.programme)).toEqual(["Zsc Plain Studies"]);
    expect((await post({ action: "ADD_APPLY", schoolId: ids.otherSchool, masterCourseId: ids.master })).body.drafts).toBe(1);
    expect(await prisma.course.count({ where: { submissionId: ids.plainDraft, code: "ZSC 201" } })).toBe(1);
    const again = await post({ action: "ADD_PREVIEW", schoolId: ids.otherSchool, masterCourseId: ids.master });
    expect(again.body.change).toEqual([]);
    expect(again.body.unchanged[0].detail).toBe("Has it already");
  });

  it("resets a draft to the starting point, its rows to the Archive and its texts in the record", async () => {
    as(ids.super);
    await prisma.submissionContent.upsert({
      where: { submissionId: ids.plainDraft },
      create: { submissionId: ids.plainDraft, philosophy: "A planted defect: too short.", sectionA: {}, sectionB: {}, sectionC: {}, sectionD: {}, sectionE: {}, sectionF: {}, sectionG: {}, sectionH: {} },
      update: { philosophy: "A planted defect: too short." },
    });
    await prisma.course.create({ data: { submissionId: ids.plainDraft, code: "ZSC 399", title: "Planted Defect", units: 9, level: 300, semester: 2, status: "CORE" } });
    await prisma.comment.create({ data: { submissionId: ids.plainDraft, authorId: ids.super, content: "A planted comment.", phase: 1 } });
    await prisma.submission.update({ where: { id: ids.plainDraft }, data: { offersSiwes: true } });
    const rowsBefore = await prisma.course.count({ where: { submissionId: ids.plainDraft } });

    const preview = await post({ action: "RESET_PREVIEW", programmeIds: [ids.plainProgramme] });
    expect(preview.body.change).toHaveLength(1);
    expect(preview.body.change[0].detail).toContain(`Clears ${rowsBefore} course rows to the Archive`);
    expect((await post({ action: "RESET_APPLY", programmeIds: [ids.plainProgramme], reason: "Clean for the real Head." })).status).toBe(400);
    const reset = await post({ action: "RESET_APPLY", programmeIds: [ids.plainProgramme], reason: "Clean for the real Head.", confirm: "DELETE" });
    expect(reset.body).toMatchObject({ drafts: 1, skipped: [] });

    expect(await prisma.course.count({ where: { submissionId: ids.plainDraft, code: "ZSC 399" } })).toBe(0);
    expect(await prisma.archivedRecord.count({ where: { entityType: "COURSE_ROW", label: { contains: "ZSC 399" } } })).toBe(1);
    expect(await prisma.comment.count({ where: { submissionId: ids.plainDraft } })).toBe(0);
    // Zsc Plain Studies has no 2023-2027 text to carry, so its texts start empty.
    expect((await prisma.submissionContent.findUniqueOrThrow({ where: { submissionId: ids.plainDraft } })).philosophy).toBeNull();
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: ids.plainDraft } })).offersSiwes).toBeNull();
    // Pre-filled again: General Education, the AI course included.
    expect(await prisma.course.count({ where: { submissionId: ids.plainDraft, code: AI_COURSE.code } })).toBe(1);
    const record = await prisma.activityLog.findFirstOrThrow({ where: { entityId: ids.plainDraft, action: "DRAFT_RESET" } });
    expect(JSON.stringify(record.metadata)).toContain("A planted defect: too short.");
  });

  it("removes a course to the Archive only with DELETE typed and a reason", async () => {
    as(ids.super);
    const preview = await post({ action: "REMOVE_PREVIEW", schoolId: ids.otherSchool, code: "zsc 201" });
    expect(preview.body.change).toHaveLength(1);
    expect((await post({ action: "REMOVE_APPLY", schoolId: ids.otherSchool, code: "ZSC 201", reason: "Taught elsewhere from 2027." })).status).toBe(400);
    expect((await post({ action: "REMOVE_APPLY", schoolId: ids.otherSchool, code: "ZSC 201", reason: "short", confirm: "DELETE" })).status).toBe(400);
    const removed = await post({ action: "REMOVE_APPLY", schoolId: ids.otherSchool, code: "ZSC 201", reason: "Taught elsewhere from 2027.", confirm: "DELETE" });
    expect(removed.body).toMatchObject({ drafts: 1, skipped: [] });
    expect(await prisma.course.count({ where: { submissionId: ids.plainDraft, code: "ZSC 201" } })).toBe(0);
    expect(await prisma.archivedRecord.count({ where: { entityType: "COURSE_ROW", label: { contains: "ZSC 201" } } })).toBeGreaterThanOrEqual(1);
  });
});
