import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
// Release R4: the desks of Academic Planning Vetting (Phase 3) and
// Departmental Revision (Phase 4), section 7.1 to 7.3. Uses its own ids
// (zld-...) and cleans up after itself.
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
import { GET as readDesk } from "@/app/api/calendar/desk/route";
import { type CalendarSettings, applyCalendarSettings } from "@/lib/calendar/settings";
import { loadActiveCycleCalendar } from "@/lib/calendar/desk";
import { officerDesk, revisionDesks } from "@/lib/desk/later-phases";
import { planDay } from "@/lib/agent/run";
import { controlTower } from "@/lib/oversight/control-tower";
import { summaryDetails } from "@/lib/oversight/weekly-summary";

const ids = {
  school: "zld-school",
  dept: "zld-dept",
  pa: "zld-pa",
  pb: "zld-pb",
  hod: "zld-hod",
  dean: "zld-dean",
  officer: "zld-officer",
  super: "zld-super",
  cycle: "zld-cycle",
  vetting: "zld-vetting",
  revision: "zld-revision",
};
const users = [ids.hod, ids.dean, ids.officer, ids.super];
const drafts = [ids.vetting, ids.revision];
const settings = JSON.parse(readFileSync(join(process.cwd(), "data/calendar/2027-2031.json"), "utf8")) as CalendarSettings;
const as = (userId: string) => {
  authState.userId = userId;
};

async function cleanUp() {
  await prisma.agentMessage.deleteMany({ where: { recipientId: { in: users } } });
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: drafts } }] } });
  await prisma.comment.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.submission.deleteMany({ where: { id: { in: drafts } } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: { in: [ids.pa, ids.pb] } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZLDS", name: "School of Desk Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZLDS-A", name: "Department of Desks", schoolId: ids.school } });
  await prisma.programme.createMany({
    data: [
      { id: ids.pa, code: "ZLDS-A-ONE", name: "Vetted Studies", departmentId: ids.dept, duration: 4 },
      { id: ids.pb, code: "ZLDS-A-TWO", name: "Revised Studies", departmentId: ids.dept, duration: 4 },
    ],
  });
  const person = (id: string, role: "HOD" | "DEAN" | "ADMIN" | "SUPER_ADMIN", extra: object = {}) => ({
    id,
    email: `${id}@babcock.edu.ng`,
    firstName: "Zld",
    lastName: id.replace("zld-", ""),
    role,
    ...extra,
  });
  await prisma.user.createMany({
    data: [
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept, title: "Dr." }),
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.officer, "ADMIN", { schoolId: ids.school, title: "Mrs." }),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" })),
    skipDuplicates: true,
  });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "R4 desk cycle", createdById: ids.super, isActive: true, startedAt: new Date("2100-03-01T00:00:00Z") } });
  await prisma.$transaction((tx) => applyCalendarSettings(tx, ids.cycle, settings));
  // One programme waiting for the officer's vetting; one back with the department for revision.
  await prisma.submission.createMany({
    data: [
      { id: ids.vetting, title: "Vetted", programmeId: ids.pa, cycleId: ids.cycle, createdById: ids.hod, currentPhase: 3, status: "IN_REVIEW", vettingOfficerId: ids.officer },
      { id: ids.revision, title: "Revised", programmeId: ids.pb, cycleId: ids.cycle, createdById: ids.hod, currentPhase: 4, status: "CORRECTIONS_REQUIRED", vettingOfficerId: ids.officer },
    ],
  });
  await prisma.phaseTransition.create({
    data: { submissionId: ids.vetting, fromPhase: 2, toPhase: 3, action: "APPROVE", performedById: ids.dean, transitionedAt: new Date("2027-03-08T09:00:00Z") },
  });
  const request = await prisma.phaseTransition.create({
    data: { submissionId: ids.revision, fromPhase: 3, toPhase: 4, action: "REJECT", performedById: ids.officer, transitionedAt: new Date("2027-03-01T09:00:00Z") },
  });
  const item = (section: string, status: "OPEN" | "RESOLVED") => ({
    submissionId: ids.revision,
    authorId: ids.officer,
    content: `Fix ${section}.`,
    section,
    phase: 3,
    type: "REVISION" as const,
    status,
    transitionId: request.id,
    dueAt: new Date("2027-04-16T22:59:00Z"),
  });
  await prisma.comment.createMany({ data: [item("overview", "RESOLVED"), item("admission", "OPEN"), item("graduation", "OPEN")] });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

beforeEach(() => {
  authState.userId = null;
});

describe("R4: the vetting and revision desks", () => {
  it("measures a programme in revision by DAP's items, against the end of Departmental Revision", async () => {
    const calendar = (await loadActiveCycleCalendar())!;
    expect(calendar.cycleId).toBe(ids.cycle);
    const all = await prisma.submission.findMany({ where: { id: { in: drafts } }, include: { programme: true } });
    const desks = await revisionDesks(calendar, all, new Date("2027-03-18T08:00:00Z"));
    // Only the programme with the department counts; the one waiting for vetting isn't the Head's work.
    expect([...desks.keys()]).toEqual([ids.revision]);
    expect(desks.get(ids.revision)!.work).toEqual({
      total: 3,
      fixed: 1,
      openSections: ["Admission Requirements", "Graduation Requirements"],
      requestedOn: "2027-03-01",
      dueDate: "2027-04-16",
    });
  });

  it("measures a DAP officer by the programmes given to them, against the end of vetting", async () => {
    const calendar = (await loadActiveCycleCalendar())!;
    const desk = (await officerDesk(calendar, ids.officer, new Date("2027-03-18T08:00:00Z")))!;
    expect(desk.waiting.map((row) => row.submissionId)).toEqual([ids.vetting]);
    expect(desk).toMatchObject({ given: 2, decided: 1, dueDate: "2027-03-25" });
    expect(desk.status.status).not.toBe("ON_TRACK");
    // Before vetting opens an officer with nothing waiting has nothing to do.
    await prisma.submission.update({ where: { id: ids.vetting }, data: { status: "CORRECTIONS_REQUIRED", currentPhase: 4 } });
    expect((await officerDesk(calendar, ids.officer, new Date("2027-03-18T08:00:00Z")))!.status.reason).toBe("On track: nothing left to do.");
    await prisma.submission.update({ where: { id: ids.vetting }, data: { status: "IN_REVIEW", currentPhase: 3 } });
  });

  it("counts each desk down to its own phase on My desk", async () => {
    as(ids.hod);
    const head = await (await readDesk(new NextRequest("http://localhost/api/calendar/desk"))).json();
    // The Head has nothing left in drafting, so the revision's date is theirs.
    expect(head.desk).toMatchObject({ label: "Departmental Revision", dueDate: "2027-04-16" });
    expect(head.programmes.find((row: { submissionId: string }) => row.submissionId === ids.revision).countdown.statusReason).toBeTruthy();

    as(ids.officer);
    const officer = await (await readDesk(new NextRequest("http://localhost/api/calendar/desk"))).json();
    expect(officer.desk).toMatchObject({ label: "Academic Planning Vetting", dueDate: "2027-03-25" });
    expect(officer.desk.statusReason).toBeTruthy();

    // DAP leadership keeps every phase: the next one still to close.
    as(ids.super);
    const leadership = await (await readDesk(new NextRequest("http://localhost/api/calendar/desk"))).json();
    expect(leadership.desk.label).toBe("Departmental Drafting");
  });

  it("writes to the officer and the Head about their own work, and copies DAP leadership for an officer", async () => {
    const plan = await planDay("2027-03-18");
    const officer = plan.find((item) => item.facts.deskKey === `DAP:${ids.officer}`)!;
    expect(officer.facts).toMatchObject({ stage: "VETTING", finalDate: "2027-03-25", supervisor: null });
    expect(officer.decision.reasons).toContain("final date in 7 days");
    expect(officer.preview.subject).toBe("Your vetting queue: Final date in 7 days");
    expect(officer.preview.body).toContain("Good morning, Mrs. officer.");
    expect(officer.preview.body).toContain("Vetted Studies (Department of Desks): Waiting for vetting, waiting 10 days; checklist 0 of 6 done.");
    expect(officer.preview.body).toContain("/vetting");

    const head = plan.find((item) => item.facts.deskKey === `HOD:${ids.hod}`)!;
    expect(head.facts).toMatchObject({ stage: "REVISION", finalDate: "2027-04-16", nextCheckpoint: null });
    expect(head.preview.body).toContain("Revised Studies: 1 of 3 revision items fixed. Still open: Admission Requirements, Graduation Requirements.");
    // No drafting checkpoints for a desk that is revising.
    expect(head.decision.reasons.some((reason) => reason.startsWith("CP"))).toBe(false);

    // Overdue after the end of vetting: DAP leadership is copied from the first day.
    const late = (await planDay("2027-03-31")).find((item) => item.facts.deskKey === `DAP:${ids.officer}`)!;
    expect(late.facts.status.status).toBe("OVERDUE");
    expect(late.decision.write).toBe(true);
    expect(late.cc.map((person) => person.id)).toContain(ids.super);
    expect(late.preview.body).toContain("DAP leadership can grant an extension if you need one.");
    expect(await prisma.agentMessage.count({ where: { recipientId: { in: users } } })).toBe(0);
  });

  it("shows the officers' queues and the revision desks on the control tower and in the weekly summary", async () => {
    const tower = await controlTower(new Date("2027-03-18T08:00:00Z"));
    expect(tower.officers).toEqual([expect.objectContaining({ id: ids.officer, name: "Mrs. Zld officer", waiting: 1, given: 2, decided: 1 })]);
    const revision = tower.desks.rows.find((row) => row.submissionId === ids.revision)!;
    expect(revision.reason).not.toBe("On track: nothing left to do.");
    const line = summaryDetails(tower).find(([label]) => label === "DAP officers' vetting queues")!;
    expect(line[1]).toMatch(/^1 programmes waiting; Mrs\. Zld officer: 1 waiting, /);
  });
});
