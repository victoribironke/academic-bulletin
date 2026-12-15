import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// Site restructure, Stage 2 (December 2, 2026): the Super Administrator's
// Oversight and the Dean's school dashboard. Uses its own ids (zoh-...).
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
import { GET as readOversight } from "@/app/api/oversight/route";
import { GET as readSchoolDashboard } from "@/app/api/school/dashboard/route";
import { type CalendarSettings, applyCalendarSettings } from "@/lib/calendar/settings";

const ids = { school: "zoh-school", dept: "zoh-dept", programme: "zoh-prog", dean: "zoh-dean", hod: "zoh-hod", officer: "zoh-officer", super: "zoh-super", cycle: "zoh-cycle", draft: "zoh-draft" };
const users = [ids.dean, ids.hod, ids.officer, ids.super];
const settings = JSON.parse(readFileSync(join(process.cwd(), "data/calendar/2027-2031.json"), "utf8")) as CalendarSettings;
const as = (userId: string) => {
  authState.userId = userId;
};

async function cleanUp() {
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
  await prisma.school.create({ data: { id: ids.school, code: "ZOHS", name: "School of Oversight Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZOHS-A", name: "Department of Home Pages", schoolId: ids.school } });
  const person = (id: string, role: "DEAN" | "HOD" | "ADMIN" | "SUPER_ADMIN", extra: object = {}) => ({ id, email: `${id}@babcock.edu.ng`, firstName: "Zoh", lastName: id.replace("zoh-", ""), role, ...extra });
  await prisma.user.createMany({
    data: [
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept, title: "Dr." }),
      person(ids.officer, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({ data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })) });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZOHS-A-ONE", name: "Home Page Studies", departmentId: ids.dept, duration: 4 } });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "Oversight cycle", createdById: ids.super, isActive: true, startedAt: new Date("2101-01-01T00:00:00Z") } });
  await prisma.$transaction((tx) => applyCalendarSettings(tx, ids.cycle, settings));
  await prisma.submission.create({ data: { id: ids.draft, title: "Home", programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.hod } });
  await prisma.course.createMany({
    data: [
      { submissionId: ids.draft, code: "ZOH 399", title: "Industrial Training", units: 6, level: 300, semester: 2, status: "CORE" },
      { submissionId: ids.draft, code: "ZOH 302", title: "Sharing the SIWES semester", units: 3, level: 300, semester: 2, status: "CORE" },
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

describe("Oversight, the Super Administrator's Home", () => {
  it("is the Super Administrator's alone, and gives a signal per area", async () => {
    as(ids.officer);
    expect((await readOversight()).status).toBe(403);
    as(ids.super);
    const response = await readOversight();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.cycle.id).toBe(ids.cycle);
    expect(body.signals.map((signal: { key: string }) => signal.key)).toEqual([
      "programmes", "drafting", "share", "core", "siwes", "innovation", "policy", "engagement", "checkpoints", "desks", "inbox", "grace", "reminders",
    ]);
    expect(body.signals.find((signal: { key: string }) => signal.key === "siwes")).toMatchObject({ value: "1", state: "watch" });
    // Measured by course code, with no national list named (DAP, December 15, 2026).
    expect(body.signals.find((signal: { key: string }) => signal.key === "share")).toMatchObject({ value: "0", sub: "of 1 programmes are under 70% national (NUC)", state: "ok" });
    expect(Array.isArray(body.needsYou)).toBe(true);
  });
});

describe("the Dean's school dashboard", () => {
  it("lists every programme in the Dean's school with its Head, progress and SIWES state", async () => {
    as(ids.hod);
    expect((await readSchoolDashboard(new Request("http://localhost/api/school/dashboard"))).status).toBe(403);
    as(ids.dean);
    const response = await readSchoolDashboard(new Request("http://localhost/api/school/dashboard"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.school.name).toBe("School of Oversight Tests");
    expect(body.rows).toEqual([
      expect.objectContaining({ programme: "Home Page Studies", head: "Dr. Zoh hod", share: 1, siwesToFix: true }),
    ]);
  });
});
