import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
// DAP, December 2, 2026: the Head says when drafting starts whether the
// programme runs SIWES; with yes, its semester takes the SIWES course alone.
// Uses its own ids (zsa-...).
const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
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
import { PUT as answerSiwes } from "@/app/api/submissions/[id]/siwes/route";
import { POST as createCourse } from "@/app/api/courses/route";
import { PATCH as updateCourse } from "@/app/api/courses/[id]/route";
import { runChecks } from "@/lib/checks/run";

const ids = {
  school: "zsa-school",
  dept: "zsa-dept",
  programme: "zsa-prog",
  head: "zsa-head",
  other: "zsa-other-head",
  cycle: "zsa-cycle",
  draft: "zsa-draft",
};
const users = [ids.head, ids.other];
const as = (userId: string) => {
  authState.userId = userId;
};
const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
const answer = (offersSiwes: unknown) =>
  answerSiwes(json(`/api/submissions/${ids.draft}/siwes`, "PUT", { offersSiwes }), { params: Promise.resolve({ id: ids.draft }) });
const addCourse = (code: string, title: string, level: number, semester: number, units = 3) =>
  createCourse(json("/api/courses", "POST", { submissionId: ids.draft, code, title, units, level, semester, status: "CORE" }));

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: ids.draft }] } });
  await prisma.course.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZSAS", name: "School of SIWES Answers" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZSAS-A", name: "Department of Placements", schoolId: ids.school } });
  await prisma.user.createMany({
    data: [
      { id: ids.head, email: "zsa-head@babcock.edu.ng", firstName: "Placement", lastName: "Head", role: "HOD", schoolId: ids.school, departmentId: ids.dept },
      { id: ids.other, email: "zsa-other@babcock.edu.ng", firstName: "Other", lastName: "Head", role: "HOD" },
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })),
  });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZSAS-A-ONE", name: "Placement Studies", departmentId: ids.dept, duration: 4 } });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "SIWES answer cycle", createdById: ids.head } });
  await prisma.submission.create({ data: { id: ids.draft, title: "Placement Studies", programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.head } });
  await prisma.course.createMany({
    data: [
      { submissionId: ids.draft, code: "ZSA 302", title: "Field Methods", units: 3, level: 300, semester: 2, status: "CORE" },
      { submissionId: ids.draft, code: "GST 312", title: "Peace and Conflict Resolution", units: 2, level: 300, semester: 2, status: "CORE" },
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

describe("The SIWES question when drafting starts", () => {
  it("asks for an answer before Submit, and only someone who may edit the draft answers it", async () => {
    expect((await runChecks(ids.draft)).some((finding) => finding.key === "SIWES:answer" && finding.level === "MUST")).toBe(true);
    as(ids.other);
    expect((await answer(true)).status).toBe(403);
    as(ids.head);
    expect((await answer("yes")).status).toBe(400);
  });

  it("with yes, moves General Education out, names the Head's courses to move, and logs the answer", async () => {
    as(ids.head);
    const response = await answer(true);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ offersSiwes: true, sharing: ["ZSA 302"], moved: ["GST 312"] });
    expect(body.place.label).toBe("300 level, second semester");
    const draft = await prisma.submission.findUniqueOrThrow({ where: { id: ids.draft } });
    expect(draft).toMatchObject({ offersSiwes: true, offersSiwesById: ids.head });
    expect(await prisma.activityLog.count({ where: { entityId: ids.draft, action: "SIWES_ANSWERED" } })).toBe(1);
    const findings = await runChecks(ids.draft);
    expect(findings.some((finding) => finding.key === "SIWES:answer")).toBe(false);
    // No SIWES course yet, and ZSA 302 shares its semester.
    expect(findings.some((finding) => finding.key === "SIWES:missing" && finding.level === "MUST")).toBe(true);
    expect(findings.some((finding) => finding.key.startsWith("SIWES:shared") && finding.level === "MUST")).toBe(true);
  });

  it("refuses any other course in the SIWES semester, on adding and on moving, but takes the SIWES course", async () => {
    as(ids.head);
    const refused = await addCourse("ZSA 304", "Survey Design", 300, 2);
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("SIWES_SEMESTER");
    expect((await addCourse("ZSA 304", "Survey Design", 300, 1)).status).toBe(201);

    const moved = await prisma.course.findFirstOrThrow({ where: { submissionId: ids.draft, code: "ZSA 304" } });
    const move = await updateCourse(json(`/api/courses/${moved.id}`, "PATCH", { semester: 2 }), { params: Promise.resolve({ id: moved.id }) });
    expect(move.status).toBe(409);
    expect((await prisma.course.findUniqueOrThrow({ where: { id: moved.id } })).semester).toBe(1);

    expect((await addCourse("ZSA 399", "SIWES", 300, 2, 6)).status).toBe(201);
    expect((await runChecks(ids.draft)).some((finding) => finding.key === "SIWES:missing")).toBe(false);
  });

  it("with no, lets other courses into that semester and flags a SIWES course left in the draft", async () => {
    as(ids.head);
    expect((await answer(false)).status).toBe(200);
    expect((await addCourse("ZSA 306", "Research Ethics", 300, 2)).status).toBe(201);
    const declined = (await runChecks(ids.draft)).find((finding) => finding.key.startsWith("SIWES:declined"));
    expect(declined?.level).toBe("MUST");
    expect(declined?.items).toEqual(["ZSA 399"]);
    expect(await prisma.activityLog.count({ where: { entityId: ids.draft, action: "SIWES_ANSWERED" } })).toBe(2);
  });
});
