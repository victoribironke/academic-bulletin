import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// DAP, December 2, 2026: draft copies at every level, official copies only
// from or with the Super Administrator, and a completed cycle read-only.
// Uses its own ids (zoc-...).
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
import { getApiUser } from "@/lib/api-auth";
import { canExportBulletin } from "@/lib/bulletin/access";
import { GET as exportBulletin } from "@/app/api/bulletin/export/route";
import { GET as listCopies, POST as askCopy } from "@/app/api/bulletin/official-copies/route";
import { PATCH as decideCopy } from "@/app/api/bulletin/official-copies/[id]/route";
import { POST as completeCycle } from "@/app/api/cycles/[id]/complete/route";
import { PATCH as updateCourse } from "@/app/api/courses/[id]/route";

const ids = {
  school: "zoc-school",
  other: "zoc-other-school",
  dept: "zoc-dept",
  programme: "zoc-prog",
  hod: "zoc-hod",
  dean: "zoc-dean",
  officer: "zoc-officer",
  super: "zoc-super",
  cycle: "zoc-cycle",
  draft: "zoc-draft",
  course: "zoc-course",
};
const users = [ids.hod, ids.dean, ids.officer, ids.super];
const COLLEGE = "Zoc College of Tests";
const as = (userId: string) => {
  state.userId = userId;
};
const json = (method: string, body?: unknown) =>
  new Request("http://localhost", { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const exportAs = (query: string) => exportBulletin(new Request(`http://localhost/api/bulletin/export?${query}`));
const me = async () => (await getApiUser())!;

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { actorId: { in: users } } });
  await prisma.officialCopyRequest.deleteMany({ where: { requesterId: { in: users } } });
  await prisma.course.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: { in: [ids.school, ids.other] } } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.createMany({
    data: [
      { id: ids.school, code: "ZOCS", name: "School of Copies", collegeName: COLLEGE },
      { id: ids.other, code: "ZOCO", name: "School of Other Copies" },
    ],
  });
  await prisma.department.create({ data: { id: ids.dept, code: "ZOCS-A", name: "Department of Copies", schoolId: ids.school } });
  const person = (id: string, role: "HOD" | "DEAN" | "ADMIN" | "SUPER_ADMIN", extra: object = {}) => ({
    id,
    email: `${id}@babcock.edu.ng`,
    firstName: "Zoc",
    lastName: id.replace("zoc-", ""),
    role,
    ...extra,
  });
  await prisma.user.createMany({
    data: [
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.officer, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })),
  });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZOCS-A-ONE", name: "Copy Studies", departmentId: ids.dept, duration: 4 } });
  // Newer than any other test cycle, so it is "the current cycle" here.
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "Copies cycle", createdById: ids.super, isActive: true, startedAt: new Date("2099-01-01T00:00:00Z") } });
  await prisma.submission.create({ data: { id: ids.draft, title: "Copy Studies", programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.hod } });
  await prisma.course.create({ data: { id: ids.course, submissionId: ids.draft, code: "ZOC 101", title: "Copying", units: 3, level: 100, semester: 1, status: "CORE" } });
});

afterAll(async () => {
  await cleanUp();
  state.userId = null;
});

beforeEach(() => {
  state.userId = null;
});

describe("Copies of the curriculum at each level", () => {
  it("lets each person generate their own levels; the university is the Super Administrator's", async () => {
    as(ids.hod);
    expect(await canExportBulletin(await me(), { level: "department", departmentId: ids.dept })).toBe(true);
    expect(await canExportBulletin(await me(), { level: "school", schoolId: ids.school })).toBe(false);
    as(ids.dean);
    expect(await canExportBulletin(await me(), { level: "school", schoolId: ids.school })).toBe(true);
    expect(await canExportBulletin(await me(), { level: "college", college: COLLEGE })).toBe(true);
    expect(await canExportBulletin(await me(), { level: "college", college: "Another College" })).toBe(false);
    as(ids.officer);
    expect(await canExportBulletin(await me(), { level: "college", college: COLLEGE })).toBe(true);
    expect(await canExportBulletin(await me(), { level: "institution" })).toBe(false);
    as(ids.super);
    expect(await canExportBulletin(await me(), { level: "institution" })).toBe(true);
  });

  it("gives everyone but the Super Administrator a DRAFT copy only", async () => {
    as(ids.hod);
    const draft = await exportAs(`level=programme&programmeId=${ids.programme}&format=docx`);
    expect(draft.status).toBe(200);
    expect(draft.headers.get("Content-Disposition")).toContain("_DRAFT.docx");
    const refused = await exportAs(`level=programme&programmeId=${ids.programme}&format=docx&official=1`);
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe("OFFICIAL_COPY_NOT_AUTHORISED");
    as(ids.super);
    const official = await exportAs(`level=programme&programmeId=${ids.programme}&format=docx&official=1`);
    // The Super Administrator may; an incomplete programme is still refused as official.
    expect([200, 422]).toContain(official.status);
  });

  it("makes the cycle's drafts read-only once the Super Administrator declares it complete", async () => {
    as(ids.officer);
    expect((await completeCycle(json("POST", { confirm: "Copies cycle" }), { params: Promise.resolve({ id: ids.cycle }) })).status).toBe(403);
    as(ids.super);
    expect((await completeCycle(json("POST", { confirm: "wrong" }), { params: Promise.resolve({ id: ids.cycle }) })).status).toBe(400);
    expect((await completeCycle(json("POST", { confirm: "Copies cycle" }), { params: Promise.resolve({ id: ids.cycle }) })).status).toBe(200);
    as(ids.hod);
    const refused = await updateCourse(
      new Request("http://localhost", { method: "PATCH", body: JSON.stringify({ units: 2 }) }) as never,
      { params: Promise.resolve({ id: ids.course }) },
    );
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatch(/cycle is complete/);
  });

  it("then lets a Head ask for an official copy, which the Super Administrator authorises for 30 days", async () => {
    as(ids.hod);
    expect((await askCopy(json("POST", { level: "school", id: ids.school, reason: "For the school board's archive." }))).status).toBe(403);
    expect((await askCopy(json("POST", { level: "department", id: ids.dept, reason: "short" }))).status).toBe(400);
    const asked = await askCopy(json("POST", { level: "department", id: ids.dept, reason: "For the department's own archive and accreditation file." }));
    expect(asked.status).toBe(201);
    expect((await askCopy(json("POST", { level: "department", id: ids.dept, reason: "For the department's own archive and accreditation file." }))).status).toBe(409);
    const { id } = await asked.json();

    as(ids.officer);
    expect((await decideCopy(json("PATCH", { approve: true }), { params: Promise.resolve({ id }) })).status).toBe(403);
    as(ids.super);
    const listed = await (await listCopies()).json();
    expect(listed.canDecide).toBe(true);
    expect(listed.requests.find((row: { id: string }) => row.id === id)).toMatchObject({ status: "PENDING", scopeName: "Department of Copies" });
    expect((await decideCopy(json("PATCH", { approve: true }), { params: Promise.resolve({ id }) })).status).toBe(200);

    as(ids.hod);
    const mine = await (await listCopies()).json();
    expect(mine.requests).toEqual([expect.objectContaining({ id, status: "APPROVED", usable: true, mine: true })]);
    const official = await exportAs(`level=department&departmentId=${ids.dept}&format=docx&official=1`);
    expect([200, 422]).toContain(official.status);
    expect(official.status).not.toBe(403);
    // Only for that department: the programme still needs its own authorisation.
    expect((await exportAs(`level=programme&programmeId=${ids.programme}&format=docx&official=1`)).status).toBe(403);
  });
});
