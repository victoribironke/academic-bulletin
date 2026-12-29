import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
// Site restructure, Stage 2 (December 2, 2026): settings that change the cycle
// for everyone are the Super Administrator's; DAP officers keep the daily work.
// Uses its own ids (zdp-...).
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
import { POST as createSchool } from "@/app/api/schools/route";
import { PATCH as editUser } from "@/app/api/users/[id]/route";
import { POST as sendInvite } from "@/app/api/users/[id]/invite/route";
import { GET as listUsers } from "@/app/api/users/route";
import { POST as agentAction } from "@/app/api/agent/route";
import { GET as readActivityLog } from "@/app/api/activity-log/route";
import { GET as readArchive } from "@/app/api/archive/route";
import { POST as createCycle } from "@/app/api/cycles/route";
import { PUT as editCycle } from "@/app/api/cycles/[id]/route";
import { POST as uploadPolicy } from "@/app/api/policy/route";
import { GET as readPwa, POST as setPwa } from "@/app/api/pwa/route";
import { PWA_SETTING_KEY } from "@/lib/pwa";

const ids = { school: "zdp-school", dept: "zdp-dept", officer: "zdp-officer", super: "zdp-super", head: "zdp-head" };
const users = [ids.officer, ids.super, ids.head];
const as = (userId: string) => {
  authState.userId = userId;
};
const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });

async function cleanUp() {
  await prisma.appSetting.deleteMany({ where: { key: PWA_SETTING_KEY } });
  await prisma.agentControl.deleteMany({ where: { key: { in: [`pause:HOD:${ids.head}`, "pause:ALL"] }, updatedById: { in: users } } });
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: users } }] } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.school.deleteMany({ where: { code: { in: ["ZDPS", "ZDPX"] } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZDPS", name: "School of Director Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZDPS-A", name: "Department of Powers", schoolId: ids.school } });
  await prisma.user.createMany({
    data: [
      { id: ids.officer, email: "zdp-officer@babcock.edu.ng", firstName: "Desk", lastName: "Officer", role: "ADMIN" },
      { id: ids.super, email: "zdp-super@babcock.edu.ng", firstName: "Deputy", lastName: "Director", role: "SUPER_ADMIN" },
      { id: ids.head, email: "zdp-head@babcock.edu.ng", firstName: "Some", lastName: "Head", role: "HOD", schoolId: ids.school, departmentId: ids.dept },
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })),
  });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

beforeEach(() => {
  authState.userId = null;
});

describe("Director-level powers (site restructure, Stage 2)", () => {
  it("lets only the Super Administrator create schools and review cycles", async () => {
    as(ids.officer);
    expect((await createSchool(json("/api/schools", "POST", { name: "School of Refusals", code: "ZDPX" }))).status).toBe(403);
    expect((await createCycle(json("/api/cycles", "POST", { name: "Refused cycle" }))).status).toBe(403);
    as(ids.super);
    expect((await createSchool(json("/api/schools", "POST", { name: "School of Approvals", code: "ZDPX" }))).status).toBe(201);
  });

  it("closes the active review cycle only when the request names it", async () => {
    as(ids.super);
    const active = () => prisma.reviewCycle.findMany({ where: { isActive: true }, select: { id: true } });
    const before = await active();
    const made: string[] = [];
    const create = async (body: object) => {
      const response = await createCycle(json("/api/cycles", "POST", body));
      const data = await response.json();
      if (response.status === 201) made.push(data.id);
      return { status: response.status, data };
    };
    try {
      await prisma.reviewCycle.updateMany({ where: { isActive: true }, data: { isActive: false } });
      const running = await create({ name: "ZDP running" });
      expect(running.status).toBe(201);
      // Created closed, as the switch says.
      const prepared = await create({ name: "ZDP prepared", isActive: false });
      expect(prepared.data.isActive).toBe(false);
      expect(await active()).toEqual([{ id: running.data.id }]);
      // Active, without naming what it closes: refused, and nothing changes.
      const refused = await create({ name: "ZDP refused", isActive: true });
      expect(refused).toMatchObject({ status: 409, data: { code: "CLOSES_ACTIVE_CYCLE", active: { id: running.data.id } } });
      const open = (replaces?: string) =>
        editCycle(json(`/api/cycles/${prepared.data.id}`, "PUT", { isActive: true, ...(replaces && { replaces }) }), { params: Promise.resolve({ id: prepared.data.id }) });
      expect((await open()).status).toBe(409);
      expect(await active()).toEqual([{ id: running.data.id }]);
      expect((await open(running.data.id)).status).toBe(200);
      expect(await active()).toEqual([{ id: prepared.data.id }]);
    } finally {
      await prisma.reviewCycle.deleteMany({ where: { id: { in: made } } });
      await prisma.reviewCycle.updateMany({ where: { id: { in: before.map((cycle) => cycle.id) } }, data: { isActive: true } });
    }
  });

  it("leaves every change on People and access to the Super Administrator", async () => {
    const params = { params: Promise.resolve({ id: ids.head }) };
    as(ids.officer);
    const renamed = await editUser(json(`/api/users/${ids.head}`, "PATCH", { firstName: "Corrected" }), params);
    expect(renamed.status).toBe(403);
    expect((await renamed.json()).error).toBe("Only the Super Administrator changes people's records on People and access.");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.head } })).firstName).toBe("Some");
    expect((await editUser(json(`/api/users/${ids.head}`, "PATCH", { role: "DEAN" }), params)).status).toBe(403);
    expect((await editUser(json(`/api/users/${ids.head}`, "PATCH", { departmentId: null }), params)).status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.head } })).role).toBe("HOD");
    expect((await sendInvite(json(`/api/users/${ids.head}/invite`, "POST", {}), params)).status).toBe(403);
    // An officer still reads the list.
    expect((await listUsers()).status).toBe(200);

    as(ids.super);
    expect((await editUser(json(`/api/users/${ids.head}`, "PATCH", { firstName: "Corrected" }), params)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.head } })).firstName).toBe("Corrected");
  });

  it("lets an officer pause one desk, but only the Super Administrator pauses everyone", async () => {
    as(ids.officer);
    expect((await agentAction(json("/api/agent", "POST", { action: "pause" }))).status).toBe(403);
    expect((await agentAction(json("/api/agent", "POST", { action: "pause", deskKey: `HOD:${ids.head}`, reason: "On leave this week" }))).status).toBe(200);
    expect(await prisma.agentControl.findUnique({ where: { key: "pause:ALL" } })).toBeNull();
  });

  it("keeps the activity log, the archive and the Academic Policy upload from officers", async () => {
    as(ids.officer);
    expect((await readActivityLog(new NextRequest("http://localhost/api/activity-log"))).status).toBe(403);
    expect((await readArchive()).status).toBe(403);
    expect((await uploadPolicy(json("/api/policy", "POST", { label: "Refused", content: "# Policy" }))).status).toBe(403);
    as(ids.super);
    expect((await readActivityLog(new NextRequest("http://localhost/api/activity-log"))).status).toBe(200);
    expect((await readArchive()).status).toBe(200);
  });

  it("lets only the Super Administrator switch the installable app off, and every signed-in page can read it", async () => {
    as(ids.officer);
    expect((await setPwa(json("/api/pwa", "POST", { enabled: false }))).status).toBe(403);
    expect(await (await readPwa()).json()).toMatchObject({ enabled: true });
    as(ids.super);
    expect((await setPwa(json("/api/pwa", "POST", { enabled: "no" }))).status).toBe(400);
    expect(await (await setPwa(json("/api/pwa", "POST", { enabled: false }))).json()).toEqual({ enabled: false });
    as(ids.head);
    expect(await (await readPwa()).json()).toMatchObject({ enabled: false });
    as(ids.super);
    expect(await (await setPwa(json("/api/pwa", "POST", { enabled: true }))).json()).toEqual({ enabled: true });
  });
});
