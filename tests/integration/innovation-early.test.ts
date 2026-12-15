import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
// Site restructure, Stage 2 (December 2, 2026): Babcock innovation, links to
// national courses, and vetting while the department drafts. Ids zie-...
const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/clock", () => ({ calendarNow: async () => new Date("2026-12-15T09:00:00+01:00") }));
vi.mock("@/auth", () => {
  const access = () => (authState.userId ? { userId: authState.userId, sessionId: `session-${authState.userId}`, mfa: "verified" } : null);
  return {
    auth: async () => (authState.userId ? { user: { id: authState.userId } } : null),
    getSessionAccess: async () => access(),
    getSessionUserId: async () => access()?.userId ?? null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    handlers: {},
  };
});
import prisma from "@/lib/prisma";
import { PATCH as editCourse } from "@/app/api/courses/[id]/route";
import { PATCH as decideLink } from "@/app/api/courses/[id]/national-link/route";
import { GET as readMarks, PUT as putMark } from "@/app/api/submissions/[id]/vetting-marks/route";
import { POST as addObservation } from "@/app/api/submissions/[id]/observations/route";
import { GET as readAdvice } from "@/app/api/submissions/[id]/early-advice/route";
import { runChecks } from "@/lib/checks/run";

const ids = {
  school: "zie-school", dept: "zie-dept", programme: "zie-prog", hod: "zie-hod", officer: "zie-officer",
  cycle: "zie-cycle", draft: "zie-draft", national: "zie-mc-101", babcock: "zie-c-210", linked: "zie-c-220",
};
const users = [ids.hod, ids.officer];
const as = (userId: string) => {
  authState.userId = userId;
};
const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const draftParams = { params: Promise.resolve({ id: ids.draft }) };
const courseParams = (id: string) => ({ params: Promise.resolve({ id }) });

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { actorId: { in: users } } });
  await prisma.vettingMark.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.dapObservation.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.course.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submissionContent.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.programmeCourse.deleteMany({ where: { programmeId: ids.programme } });
  await prisma.masterCourse.deleteMany({ where: { id: ids.national } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZIES", name: "School of Innovation Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZIES-A", name: "Department of New Ideas", schoolId: ids.school } });
  await prisma.user.createMany({
    data: [
      { id: ids.hod, email: "zie-hod@babcock.edu.ng", firstName: "Zie", lastName: "Head", role: "HOD", schoolId: ids.school, departmentId: ids.dept },
      { id: ids.officer, email: "zie-officer@babcock.edu.ng", firstName: "Zie", lastName: "Officer", role: "ADMIN" },
    ],
  });
  await prisma.mfaVerification.createMany({ data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })) });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZIES-A-ONE", name: "Innovation Studies", departmentId: ids.dept, duration: 4 } });
  await prisma.masterCourse.create({ data: { id: ids.national, code: "ZIE 101", title: "National foundations", units: 3, level: 100, semester: 1, curriculumSource: "CCMAS 2023" } });
  await prisma.programmeCourse.create({ data: { programmeId: ids.programme, courseId: ids.national, isCore: true } });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "Innovation cycle", createdById: ids.officer, isActive: false, startedAt: new Date("2100-02-01T00:00:00Z") } });
  await prisma.submission.create({ data: { id: ids.draft, title: "Innovation", programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.hod, content: { create: { mission: "To teach new things." } } } });
  await prisma.course.createMany({
    data: [
      { id: ids.babcock, submissionId: ids.draft, code: "BU-ZIE 210", title: "Design studio", units: 3, level: 200, semester: 1, status: "CORE" },
      { id: ids.linked, submissionId: ids.draft, code: "BU-ZIE 220", title: "Foundations taught the Babcock way", units: 3, level: 200, semester: 2, status: "CORE" },
    ],
  });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

beforeEach(() => {
  authState.userId = null;
});

describe("Babcock innovation and national links", () => {
  it("asks every Babcock course for its innovation, and clears once it is stated", async () => {
    const before = (await runChecks(ids.draft)).find((result) => result.rule === "INNOV");
    expect(before).toMatchObject({ level: "MUST", items: ["BU-ZIE 210", "BU-ZIE 220"] });
    as(ids.hod);
    expect((await editCourse(json(`/api/courses/${ids.babcock}`, "PATCH", { innovationTypes: ["MAGIC"] }), courseParams(ids.babcock))).status).toBe(400);
    const saved = await editCourse(
      json(`/api/courses/${ids.babcock}`, "PATCH", { innovationTypes: ["TECHNOLOGY", "ENTERPRISE"], innovationStatement: "Students build and pitch a working product with a local firm each semester." }),
      courseParams(ids.babcock),
    );
    expect(saved.status).toBe(200);
    expect((await runChecks(ids.draft)).find((result) => result.rule === "INNOV")?.items).toEqual(["BU-ZIE 220"]);
  });

  it("lets the Head link a Babcock course to a national one, which counts once DAP confirms", async () => {
    as(ids.hod);
    expect((await editCourse(json(`/api/courses/${ids.linked}`, "PATCH", { nationalCode: "XYZ 999" }), courseParams(ids.linked))).status).toBe(400);
    expect((await editCourse(json(`/api/courses/${ids.linked}`, "PATCH", { nationalCode: "ZIE 101" }), courseParams(ids.linked))).status).toBe(200);
    // Linked, it needs no innovation statement, but the national course is still missing until DAP confirms.
    let results = await runChecks(ids.draft);
    expect(results.find((result) => result.rule === "INNOV")).toBeUndefined();
    expect(results.find((result) => result.key.startsWith("N70:missing"))?.items).toEqual(["ZIE 101"]);
    expect((await decideLink(json(`/api/courses/${ids.linked}/national-link`, "PATCH", { confirm: true }), courseParams(ids.linked))).status).toBe(403);
    as(ids.officer);
    expect((await decideLink(json(`/api/courses/${ids.linked}/national-link`, "PATCH", { confirm: true }), courseParams(ids.linked))).status).toBe(200);
    results = await runChecks(ids.draft);
    expect(results.find((result) => result.key.startsWith("N70:missing"))).toBeUndefined();
  });
});

describe("vetting while the department drafts", () => {
  it("marks a section, notices a later change, and keeps the marks from the department", async () => {
    as(ids.hod);
    expect((await readMarks(json(`/api/submissions/${ids.draft}/vetting-marks`, "GET"), draftParams)).status).toBe(403);
    as(ids.officer);
    expect((await putMark(json(`/api/submissions/${ids.draft}/vetting-marks`, "PUT", { section: "overview", status: "NEEDS_WORK", note: "no" }), draftParams)).status).toBe(400);
    const marked = await putMark(json(`/api/submissions/${ids.draft}/vetting-marks`, "PUT", { section: "overview", status: "LOOKS_RIGHT" }), draftParams);
    expect(marked.status).toBe(200);
    expect((await marked.json()).marks).toEqual([expect.objectContaining({ section: "overview", status: "LOOKS_RIGHT", changedSince: false })]);
    await prisma.submissionContent.update({ where: { submissionId: ids.draft }, data: { mission: "To teach new things, and to teach them well." } });
    const after = await (await readMarks(json(`/api/submissions/${ids.draft}/vetting-marks`, "GET"), draftParams)).json();
    expect(after.marks[0]).toMatchObject({ section: "overview", changedSince: true });
    // A mark is never work on the draft.
    expect(await prisma.activityLog.count({ where: { entityId: ids.draft, actorId: ids.officer, action: "VETTING_MARK_SET" } })).toBe(0);
  });

  it("shows the department only the observations shared as early advice", async () => {
    as(ids.officer);
    expect((await addObservation(json(`/api/submissions/${ids.draft}/observations`, "POST", { section: "overview", note: "Private: compare with last year." }), draftParams)).status).toBe(201);
    expect((await addObservation(json(`/api/submissions/${ids.draft}/observations`, "POST", { section: "overview", note: "Name the department in the mission.", shared: true }), draftParams)).status).toBe(201);
    as(ids.hod);
    const advice = await (await readAdvice(json(`/api/submissions/${ids.draft}/early-advice`, "GET"), draftParams)).json();
    expect(advice.advice).toEqual([expect.objectContaining({ section: "overview", note: "Name the department in the mission." })]);
  });
});
