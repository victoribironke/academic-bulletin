import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// DAP officers watch programmes while the Heads draft them, with private
// notes and observations (December 1, 2026). Uses its own ids (zob-...).
const authState = vi.hoisted(() => ({ userId: null as string | null }));
const mail = vi.hoisted(() => ({ sent: 0 }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/clock", () => ({ calendarNow: async () => new Date("2026-12-15T09:00:00+01:00") }));
vi.mock("@/lib/email/resend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/resend")>()),
  sendEmail: vi.fn(async () => {
    mail.sent += 1;
    return true;
  }),
}));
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
import { GET as readObservations, POST as addObservation } from "@/app/api/submissions/[id]/observations/route";
import { PATCH as changeObservation } from "@/app/api/submissions/[id]/observations/[observationId]/route";
import { GET as readWatch } from "@/app/api/vetting/watch/route";
import { type CalendarSettings, applyCalendarSettings } from "@/lib/calendar/settings";
import { waitingWorkFor } from "@/lib/desk/waiting";
import type { ApiUser } from "@/lib/api-auth";

const ids = {
  school: "zob-school",
  dept: "zob-dept",
  programme: "zob-prog",
  hod: "zob-hod",
  dean: "zob-dean",
  officer: "zob-officer",
  admin2: "zob-admin2",
  super: "zob-super",
  cycle: "zob-cycle",
  draft: "zob-draft",
};
const users = [ids.hod, ids.dean, ids.officer, ids.admin2, ids.super];
const settings = JSON.parse(readFileSync(join(process.cwd(), "data/calendar/2027-2031.json"), "utf8")) as CalendarSettings;
const json = (method: string, body?: unknown) =>
  ({ method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) }) as const;
const params = { params: Promise.resolve({ id: ids.draft }) };
const as = (userId: string) => {
  authState.userId = userId;
};
const read = async (userId: string) => {
  as(userId);
  return readObservations(new Request("http://localhost/x"), params);
};
const add = async (userId: string, body: object) => {
  as(userId);
  return addObservation(new Request("http://localhost/x", json("POST", body)), params);
};
const change = async (userId: string, observationId: string, body: object) => {
  as(userId);
  return changeObservation(new Request("http://localhost/x", json("PATCH", body)), { params: Promise.resolve({ id: ids.draft, observationId }) });
};
const watch = async (userId: string, scope: "mine" | "all") => {
  as(userId);
  return readWatch(new Request(`http://localhost/api/vetting/watch?scope=${scope}`));
};
const head: ApiUser = { id: ids.hod, email: "", role: "HOD", isActive: true, departmentId: ids.dept, schoolId: ids.school, programmeIds: [] };

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: ids.draft }] } });
  await prisma.dapObservation.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZOBS", name: "School of Watch Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZOBS-A", name: "Department of Watching", schoolId: ids.school } });
  const person = (id: string, role: ApiUser["role"], extra: object = {}) => ({ id, email: `${id}@babcock.edu.ng`, firstName: "Zob", lastName: id.replace("zob-", ""), role, ...extra });
  await prisma.user.createMany({
    data: [
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.officer, "ADMIN", { schoolId: ids.school, title: "Mrs." }),
      person(ids.admin2, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZOBS-A-ONE", name: "Watched Studies", departmentId: ids.dept, duration: 4, dapOfficerId: ids.officer } });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" })),
    skipDuplicates: true,
  });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "Watch cycle", createdById: ids.super, isActive: true, startedAt: new Date("2100-05-01T00:00:00Z") } });
  await prisma.$transaction((tx) => applyCalendarSettings(tx, ids.cycle, settings));
  await prisma.submission.create({
    data: { id: ids.draft, title: "Watched", programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.hod, content: { create: { mission: "To teach." } } },
  });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

beforeEach(() => {
  authState.userId = null;
});

describe("DAP observations while the Heads draft", () => {
  it("are Academic Planning's only: the department and the Dean can't read or write them", async () => {
    for (const userId of [ids.hod, ids.dean]) {
      expect((await read(userId)).status).toBe(403);
      expect((await add(userId, { note: "Looks fine so far." })).status).toBe(403);
      expect((await watch(userId, "mine")).status).toBe(403);
    }
  });

  it("are noted by section without telling or touching the department", async () => {
    const before = await prisma.submission.findUniqueOrThrow({ where: { id: ids.draft }, select: { updatedAt: true } });
    const waitingBefore = await waitingWorkFor(head);
    expect((await add(ids.officer, { section: "nowhere", note: "Mission is vague." })).status).toBe(400);
    expect((await add(ids.officer, { section: "overview", note: "Hm" })).status).toBe(400);
    const added = await add(ids.officer, { section: "overview", note: "The mission doesn't name the department yet; check at vetting." });
    expect(added.status).toBe(201);
    const { observations } = await added.json();
    expect(observations).toEqual([
      expect.objectContaining({ sectionLabel: "Programme Overview", phaseName: "Departmental Drafting", status: "OPEN", author: "Mrs. Zob officer", mine: true }),
    ]);
    expect((await add(ids.admin2, { note: "Course list not confirmed yet." })).status).toBe(201);

    // Nothing reaches the department: no email, no change to the draft, its desk or its log.
    expect(mail.sent).toBe(0);
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: ids.draft }, select: { updatedAt: true } })).updatedAt).toEqual(before.updatedAt);
    expect(await prisma.activityLog.count({ where: { entityId: ids.draft } })).toBe(0);
    expect(await prisma.activityLog.count({ where: { entityType: "DAP_OBSERVATION", action: "DAP_OBSERVATION_ADDED" , actorId: { in: users } } })).toBe(2);
    expect(await prisma.comment.count({ where: { submissionId: ids.draft } })).toBe(0);
    expect(await waitingWorkFor(head)).toEqual(waitingBefore);
  });

  it("are settled or reopened by any of Academic Planning, reworded only by their author, never deleted", async () => {
    const { observations } = await (await read(ids.officer)).json();
    const mine = observations.find((row: { author: string }) => row.author === "Mrs. Zob officer");
    expect((await change(ids.admin2, mine.id, { action: "edit", note: "Changed by someone else." })).status).toBe(403);
    expect((await change(ids.officer, mine.id, { action: "edit", note: "The mission still doesn't name the department." })).status).toBe(200);
    const settled = await (await change(ids.admin2, mine.id, { action: "settle" })).json();
    expect(settled.observations.find((row: { id: string }) => row.id === mine.id)).toMatchObject({ status: "SETTLED", settledBy: "Zob admin2", note: "The mission still doesn't name the department." });
    expect((await change(ids.officer, mine.id, { action: "reopen" })).status).toBe(200);
    expect((await change(ids.officer, mine.id, { action: "delete" })).status).toBe(400);
    expect(await prisma.dapObservation.count({ where: { submissionId: ids.draft } })).toBe(2);
  });

  it("shows each officer the drafting watch of their programmes, with progress, status and observations", async () => {
    const mine = await (await watch(ids.officer, "mine")).json();
    expect(mine.rows).toEqual([
      expect.objectContaining({
        submissionId: ids.draft,
        programme: "Watched Studies",
        officer: "Mrs. Zob officer",
        phase: 1,
        stage: "Departmental Drafting (Draft)",
        observations: { open: 2, total: 2 },
        sections: expect.objectContaining({ total: 8 }),
      }),
    ]);
    expect(mine.rows[0].status.reason).toMatch(/^(On track|Keep an eye on it|At risk|Overdue): /);
    // An officer in charge of nothing (and linked to no school) has nothing of their own to watch.
    expect((await (await watch(ids.admin2, "mine")).json()).rows.find((row: { submissionId: string }) => row.submissionId === ids.draft)).toBeUndefined();
    expect((await (await watch(ids.admin2, "all")).json()).rows.map((row: { submissionId: string }) => row.submissionId)).toContain(ids.draft);
  });
});
