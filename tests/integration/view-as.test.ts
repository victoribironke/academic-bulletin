import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
// "View as" (DAP, December 2, 2026): the Super Administrator sees the site as
// another person, read-only, and every view is logged. Uses its own ids (zva-...).
const state = vi.hoisted(() => ({ userId: null as string | null, cookie: null as string | null, marked: false }));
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
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "abrs_view_as" && state.cookie ? { name, value: state.cookie } : undefined),
    delete: (name: string) => {
      if (name === "abrs_view_as") state.cookie = null;
    },
  }),
  headers: async () => new Headers(state.marked ? { "x-abrs-view-as": "1" } : {}),
}));
import prisma from "@/lib/prisma";
import { lookupApiUser } from "@/lib/api-auth";
import { signViewAs, ViewAsReadOnlyError } from "@/lib/view-as";
import { GET as readView, POST as changeView } from "@/app/api/view-as/route";
import { GET as readMe } from "@/app/api/users/me/route";

process.env.AUTH_SECRET ??= "integration-test-secret-for-view-as";

const ids = {
  school: "zva-school",
  dept: "zva-dept",
  super: "zva-super",
  other: "zva-other-super",
  officer: "zva-officer",
  head: "zva-head",
  dean: "zva-dean",
  gone: "zva-gone",
};
const users = [ids.super, ids.other, ids.officer, ids.head, ids.dean, ids.gone];
const as = (userId: string) => {
  state.userId = userId;
};
const post = (body: unknown) =>
  new NextRequest("http://localhost/api/view-as", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const cookieFrom = (response: Response) => /abrs_view_as=([^;]*)/.exec(response.headers.get("set-cookie") ?? "")?.[1] ?? null;

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: users } }] } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: { in: [ids.school, "zva-written"] } } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZVAS", name: "School of Views" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZVAS-A", name: "Department of Looking", schoolId: ids.school } });
  await prisma.user.createMany({
    data: [
      { id: ids.super, email: "zva-super@babcock.edu.ng", firstName: "Deputy", lastName: "Director", role: "SUPER_ADMIN" },
      { id: ids.other, email: "zva-other@babcock.edu.ng", firstName: "Other", lastName: "Director", role: "SUPER_ADMIN" },
      { id: ids.officer, email: "zva-officer@babcock.edu.ng", firstName: "Desk", lastName: "Officer", role: "ADMIN" },
      { id: ids.head, email: "zva-head@babcock.edu.ng", firstName: "Viewed", lastName: "Head", role: "HOD", schoolId: ids.school, departmentId: ids.dept },
      { id: ids.dean, email: "zva-dean@babcock.edu.ng", firstName: "Viewed", lastName: "Dean", role: "DEAN", schoolId: ids.school },
      { id: ids.gone, email: "zva-gone@babcock.edu.ng", firstName: "Former", lastName: "Head", role: "HOD", isActive: false },
    ],
  });
  await prisma.mfaVerification.createMany({
    data: [ids.super, ids.other, ids.officer, ids.head, ids.dean].map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })),
  });
});

afterAll(async () => {
  await cleanUp();
  Object.assign(state, { userId: null, cookie: null, marked: false });
});

beforeEach(() => {
  Object.assign(state, { userId: null, cookie: null, marked: false });
});

describe("View as (DAP, December 2, 2026)", () => {
  it("is the Super Administrator's alone", async () => {
    for (const userId of [ids.officer, ids.head]) {
      as(userId);
      expect((await changeView(post({ userId: ids.dean }))).status).toBe(403);
      expect((await readView()).status).toBe(403);
    }
  });

  it("lists everyone active except Super Administrators", async () => {
    as(ids.super);
    const data = await (await readView()).json();
    const listed = data.people.map((person: { id: string }) => person.id);
    expect(listed).toEqual(expect.arrayContaining([ids.officer, ids.head, ids.dean]));
    expect(listed).not.toContain(ids.super);
    expect(listed).not.toContain(ids.other);
    expect(listed).not.toContain(ids.gone);
    expect(data.active).toBeNull();
  });

  it("refuses another Super Administrator, oneself and someone inactive", async () => {
    as(ids.super);
    expect((await changeView(post({ userId: ids.other }))).status).toBe(403);
    expect((await changeView(post({ userId: ids.super }))).status).toBe(400);
    expect((await changeView(post({ userId: ids.gone }))).status).toBe(404);
    expect((await changeView(post({}))).status).toBe(400);
  });

  it("shows the site as the person, logs the start, switch and stop, and leaves their record alone", async () => {
    as(ids.super);
    const before = await prisma.user.findUniqueOrThrow({ where: { id: ids.head }, select: { lastActiveAt: true } });
    const started = await changeView(post({ userId: ids.head }));
    expect(started.status).toBe(200);
    state.cookie = cookieFrom(started);
    expect(state.cookie).toBeTruthy();

    const lookup = await lookupApiUser();
    expect(lookup.user).toMatchObject({ id: ids.head, role: "HOD", departmentId: ids.dept, viewAsBy: ids.super });
    expect((await lookupApiUser({ ignoreViewAs: true })).user?.id).toBe(ids.super);
    const me = await (await readMe()).json();
    expect(me).toMatchObject({ id: ids.head, role: "HOD", viewAs: { by: { id: ids.super } } });
    expect(me.department?.name).toBe("Department of Looking");
    const after = await prisma.user.findUniqueOrThrow({ where: { id: ids.head }, select: { lastActiveAt: true } });
    expect(after.lastActiveAt).toEqual(before.lastActiveAt);

    const switched = await changeView(post({ userId: ids.dean }));
    expect(switched.status).toBe(200);
    state.cookie = cookieFrom(switched);
    expect((await lookupApiUser()).user).toMatchObject({ id: ids.dean, role: "DEAN" });
    expect((await (await readView()).json()).active).toMatchObject({ id: ids.dean, roleLabel: "Dean" });

    const stopped = await changeView(post({ userId: null }));
    expect(stopped.status).toBe(200);
    expect(stopped.headers.get("set-cookie")).toMatch(/abrs_view_as=;/);
    state.cookie = null;
    expect((await lookupApiUser()).user?.id).toBe(ids.super);

    const log = await prisma.activityLog.findMany({ where: { actorId: ids.super, entityType: "USER" }, orderBy: { createdAt: "asc" } });
    expect(log.map((entry) => entry.action)).toEqual(["VIEW_AS_STARTED", "VIEW_AS_SWITCHED", "VIEW_AS_STOPPED"]);
    expect(log[0].description).toBe("Viewed the site as Viewed Head (Head of Department), read-only.");
    expect(log[2].description).toBe("Stopped viewing the site as Viewed Dean (Dean).");
  });

  it("ignores and removes a view cookie that isn't the signed-in person's own", async () => {
    state.cookie = signViewAs(ids.super, ids.head)!.value;
    as(ids.officer);
    expect((await lookupApiUser()).user?.id).toBe(ids.officer);
    expect(state.cookie).toBeNull();

    state.cookie = signViewAs(ids.super, ids.head, Date.now() - 3 * 60 * 60_000)!.value;
    as(ids.super);
    expect((await lookupApiUser()).user?.id).toBe(ids.super);
    expect(state.cookie).toBeNull();

    state.cookie = "forged.value";
    expect((await lookupApiUser()).user?.id).toBe(ids.super);
    expect(state.cookie).toBeNull();
  });

  it("can't write anything on a request made while viewing, though it can read", async () => {
    state.marked = true;
    await expect(prisma.school.create({ data: { id: "zva-written", code: "ZVAW", name: "Never Written" } })).rejects.toBeInstanceOf(ViewAsReadOnlyError);
    await expect(prisma.user.update({ where: { id: ids.head }, data: { firstName: "Changed" } })).rejects.toBeInstanceOf(ViewAsReadOnlyError);
    await expect(prisma.user.deleteMany({ where: { id: ids.gone } })).rejects.toBeInstanceOf(ViewAsReadOnlyError);
    expect((await prisma.user.findUnique({ where: { id: ids.head }, select: { firstName: true } }))?.firstName).toBe("Viewed");
    state.marked = false;
    expect(await prisma.school.findUnique({ where: { id: "zva-written" } })).toBeNull();
    expect(await prisma.user.findUnique({ where: { id: ids.gone }, select: { id: true } })).not.toBeNull();
  });
});
