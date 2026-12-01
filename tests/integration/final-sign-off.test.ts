import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
// Release R5: the final sign-off of each programme's text by its Head of
// Department and Dean (Phase 5). Uses its own ids (zfs-...) and cleans up.
const authState = vi.hoisted(() => ({ userId: null as string | null }));
const clock = vi.hoisted(() => ({ now: new Date("2027-05-10T09:00:00Z") }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string[]; subject: string; text?: string }[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@/lib/clock", () => ({ calendarNow: async () => clock.now }));
vi.mock("@/lib/email/resend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/resend")>()),
  sendEmail: vi.fn(async (message: { to: string[]; subject: string; text?: string }) => {
    mail.sent.push(message);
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
import { GET as readSignOff, POST as postSignOff } from "@/app/api/submissions/[id]/sign-off/route";
import { POST as transition } from "@/app/api/submissions/[id]/transition/route";
import { GET as readSubmission } from "@/app/api/submissions/[id]/route";
import { GET as readDesk } from "@/app/api/calendar/desk/route";
import { type CalendarSettings, applyCalendarSettings } from "@/lib/calendar/settings";
import { loadActiveCycleCalendar } from "@/lib/calendar/desk";
import { sendSignOffOpenNotice, signOffGate, signOffWindow } from "@/lib/submissions/sign-off";
import { waitingWorkFor } from "@/lib/desk/waiting";
import { linkStateChangeToLedger } from "@/lib/submissions/ledger";
import type { ApiUser } from "@/lib/api-auth";

const ids = {
  school: "zfs-school",
  dept: "zfs-dept",
  dept2: "zfs-dept2",
  programme: "zfs-prog",
  hod: "zfs-hod",
  hod2: "zfs-hod2",
  dean: "zfs-dean",
  admin: "zfs-admin",
  super: "zfs-super",
  cycle: "zfs-cycle",
  draft: "zfs-draft",
};
const users = [ids.hod, ids.hod2, ids.dean, ids.admin, ids.super];
const settings = JSON.parse(readFileSync(join(process.cwd(), "data/calendar/2027-2031.json"), "utf8")) as CalendarSettings;
const req = (path: string, method = "GET", body?: unknown) =>
  new NextRequest(`http://localhost${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const params = { params: Promise.resolve({ id: ids.draft }) };
const as = (userId: string) => {
  authState.userId = userId;
};
const sign = (userId: string, body: unknown = { confirm: true }) => {
  as(userId);
  return postSignOff(req(`/api/submissions/${ids.draft}/sign-off`, "POST", body), params);
};
const reason = "Test: moving an incomplete test draft on past the checks.";
const head: ApiUser = { id: ids.hod, email: "", role: "HOD", isActive: true, departmentId: ids.dept, schoolId: ids.school, programmeIds: [] };

async function cleanUp() {
  await prisma.appSetting.deleteMany({ where: { key: `signOffOpenNotice:${ids.cycle}` } });
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: [ids.draft, ids.cycle] } }] } });
  await prisma.programmeSignOff.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: { in: [ids.dept, ids.dept2] } } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZFSS", name: "School of Sign-off Tests" } });
  await prisma.department.createMany({
    data: [
      { id: ids.dept, code: "ZFSS-A", name: "Department of Signing", schoolId: ids.school },
      { id: ids.dept2, code: "ZFSS-B", name: "Department of Others", schoolId: ids.school },
    ],
  });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZFSS-A-ONE", name: "Signed Studies", departmentId: ids.dept, duration: 4 } });
  const person = (id: string, role: ApiUser["role"], extra: object = {}) => ({ id, email: `${id}@babcock.edu.ng`, firstName: "Zfs", lastName: id.replace("zfs-", ""), role, ...extra });
  await prisma.user.createMany({
    data: [
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept, title: "Dr." }),
      person(ids.hod2, "HOD", { schoolId: ids.school, departmentId: ids.dept2 }),
      person(ids.dean, "DEAN", { schoolId: ids.school, title: "Prof." }),
      person(ids.admin, "ADMIN", { schoolId: ids.school }),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" })),
    skipDuplicates: true,
  });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "R5 sign-off cycle", createdById: ids.super, isActive: true, startedAt: new Date("2100-04-01T00:00:00Z") } });
  await prisma.$transaction((tx) => applyCalendarSettings(tx, ids.cycle, settings));
  await prisma.submission.create({
    data: {
      id: ids.draft,
      title: "Signed",
      programmeId: ids.programme,
      cycleId: ids.cycle,
      createdById: ids.hod,
      currentPhase: 5,
      status: "IN_REVIEW",
      content: { create: { mission: "To teach.", vision: "To lead the region in teaching." } },
    },
  });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

beforeEach(() => {
  authState.userId = null;
});

describe("R5: the final sign-off by the Head and the Dean", () => {
  it("opens the first working day after DAP's content edit and is due on May 19, 2027", async () => {
    const calendar = (await loadActiveCycleCalendar())!;
    expect(calendar.cycleId).toBe(ids.cycle);
    // Content edit Friday, May 14; Monday, May 17 is Eid al-Adha.
    expect(signOffWindow(calendar)).toEqual({ opensOn: "2027-05-18", dueOn: "2027-05-19" });
  });

  it("waits for the window, signs only the programme's own Head and Dean, and asks them to confirm", async () => {
    clock.now = new Date("2027-05-10T09:00:00Z");
    const early = await sign(ids.hod);
    expect(early.status).toBe(409);
    expect((await early.json()).error).toBe("The final sign-off opens on Tuesday, May 18, 2027.");

    clock.now = new Date("2027-05-18T09:00:00Z");
    expect((await sign(ids.hod2)).status).toBe(403);
    expect((await sign(ids.admin)).status).toBe(403);
    expect((await sign(ids.hod, {})).status).toBe(400);
    as(ids.hod);
    const view = await (await readSignOff(req(`/api/submissions/${ids.draft}/sign-off`), params)).json();
    expect(view).toMatchObject({ canSign: "HOD", missing: ["HOD", "DEAN"], window: { open: true, opens: "Tuesday, May 18, 2027", due: "Wednesday, May 19, 2027" } });
    // On the Head's desk: the sign-off item and its countdown.
    expect((await waitingWorkFor(head, clock.now)).find((item) => item.kind === "SIGN_OFF")?.text).toBe("Sign off the final text, due Wednesday, May 19, 2027");
    const desk = await (await readDesk(new NextRequest("http://localhost/api/calendar/desk"))).json();
    expect(desk.desk).toMatchObject({ label: "Final sign-off by Heads and Deans", dueDate: "2027-05-19" });
  });

  it("keeps each sign-off with the text it was given for: a change means signing again", async () => {
    expect((await sign(ids.hod, { confirm: true, note: "All good." })).status).toBe(200);
    const signed = await (await sign(ids.dean)).json();
    expect(signed.missing).toEqual([]);
    expect(signed.entries.map((entry: { signed: { name: string; current: boolean } }) => [entry.signed.name, entry.signed.current])).toEqual([
      ["Dr. Zfs hod", true],
      ["Prof. Zfs dean", true],
    ]);
    expect(await prisma.activityLog.count({ where: { action: "FINAL_SIGN_OFF", entityId: ids.draft } })).toBe(2);

    await prisma.submissionContent.update({ where: { submissionId: ids.draft }, data: { mission: "To teach well and serve the community." } });
    expect((await signOffGate(ids.draft)).missing).toEqual(["HOD", "DEAN"]);
    expect((await waitingWorkFor(head, clock.now)).find((item) => item.kind === "SIGN_OFF")?.text).toBe(
      "The text changed after your sign-off: sign it again, due Wednesday, May 19, 2027",
    );
    expect((await sign(ids.hod)).status).toBe(200);
    expect((await signOffGate(ids.draft)).missing).toEqual(["DEAN"]);
  });

  it("holds Approve for Senate until both have signed, unless DAP gives a reason, kept with the decision", async () => {
    as(ids.super);
    const draft = await (await readSubmission(req(`/api/submissions/${ids.draft}`), params)).json();
    expect(draft.workflow.signOff).toEqual({ missing: ["DEAN"], minLength: 20 });
    const overrides = { checksOverride: { reason }, graceOverride: { reason }, override: { reason } };
    const held = await transition(req(`/api/submissions/${ids.draft}/transition`, "POST", { action: "APPROVE", ...overrides }), params);
    expect(held.status).toBe(409);
    expect(await held.json()).toMatchObject({ code: "SIGN_OFF_MISSING", missing: ["DEAN"], error: expect.stringContaining("by the Dean is still to come") });
    const short = await transition(req(`/api/submissions/${ids.draft}/transition`, "POST", { action: "APPROVE", ...overrides, signOffOverride: { reason: "Away." } }), params);
    expect(short.status).toBe(409);
    const approved = await transition(
      req(`/api/submissions/${ids.draft}/transition`, "POST", { action: "APPROVE", ...overrides, signOffOverride: { reason: "The Dean is abroad until June; DAP confirmed by phone." } }),
      params,
    );
    expect(approved.status).toBe(200);
    const row = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId: ids.draft, fromPhase: 5, action: "APPROVE" } });
    expect(row.checkReport).toMatchObject({
      signOffs: [
        { role: "HOD", signedBy: "Dr. Zfs hod", current: true },
        { role: "DEAN", signedBy: "Prof. Zfs dean", current: false },
      ],
      signOffOverride: { reason: "The Dean is abroad until June; DAP confirmed by phone.", missing: ["DEAN"] },
    });
    const log = await prisma.activityLog.findFirstOrThrow({ where: { action: "SUBMISSION_APPROVE", entityId: ids.draft } });
    expect(log.description).toContain("Approved for Senate without the final sign-off by the Dean. Reason: The Dean is abroad until June");
  });

  it("tells the Heads and Deans once, on the morning the sign-off opens", async () => {
    // Back in Consolidation for the notice (the ledger guard needs a transition row).
    await prisma.$transaction(async (tx) => {
      const back = await tx.phaseTransition.create({ data: { submissionId: ids.draft, fromPhase: 6, toPhase: 5, action: "RETURN", performedById: ids.super } });
      await linkStateChangeToLedger(tx, back.id);
      await tx.submission.update({ where: { id: ids.draft }, data: { currentPhase: 5, status: "IN_REVIEW" } });
    });
    mail.sent = [];
    expect(await sendSignOffOpenNotice(new Date("2027-05-17T07:00:00Z"))).toEqual({ sent: 0, because: "It opens on Tuesday, May 18, 2027." });
    expect(await sendSignOffOpenNotice(new Date("2027-05-18T07:00:00Z"))).toEqual({ sent: 2, because: null });
    expect(mail.sent.map((message) => message.to[0]).sort()).toEqual([`${ids.dean}@babcock.edu.ng`, `${ids.hod}@babcock.edu.ng`]);
    expect(mail.sent[0].subject).toBe("Final sign-off is open: confirm the final text by Wednesday, May 19, 2027");
    expect(mail.sent.find((message) => message.to[0].startsWith(ids.hod))?.text).toContain(`Signed Studies: http`);
    expect(await sendSignOffOpenNotice(new Date("2027-05-19T07:00:00Z"))).toEqual({ sent: 0, because: "Already sent." });
  });
});
