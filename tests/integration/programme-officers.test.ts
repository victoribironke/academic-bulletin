import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// D1 and O2: DAP names the officer in charge of each programme; a programme
// with none falls back to its school's officer. Ask DAP, vetting, the desk
// queue and the help panel all follow that. Uses its own ids (zpo-...).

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
import { GET as readHelp } from "@/app/api/help/route";
import { askDap } from "@/lib/help/ask-dap";
import { assignOnArrival } from "@/lib/vetting/vetting";
import { waitingWorkFor } from "@/lib/desk/waiting";
import { dapOfficersForUser, officerForProgramme } from "@/lib/people/officers";
import type { ApiUser } from "@/lib/api-auth";

const ids = {
  school: "zpo-school",
  dept: "zpo-dept",
  named: "zpo-prog-named",
  plain: "zpo-prog-plain",
  officer: "zpo-officer",
  schoolOfficer: "zpo-school-officer",
  hod: "zpo-hod",
  super: "zpo-super",
  cycle: "zpo-cycle",
  draftNamed: "zpo-draft-named",
  draftPlain: "zpo-draft-plain",
};
const users = [ids.officer, ids.schoolOfficer, ids.hod, ids.super];
const apiUser = (id: string, role: ApiUser["role"], extra: Partial<ApiUser> = {}): ApiUser => ({
  id,
  email: `${id}@babcock.edu.ng`,
  role,
  isActive: true,
  departmentId: null,
  schoolId: null,
  programmeIds: [],
  ...extra,
});

async function cleanUp() {
  await prisma.dapQuestion.deleteMany({ where: { submissionId: { in: [ids.draftNamed, ids.draftPlain] } } });
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: [ids.draftNamed, ids.draftPlain] } }] } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: { in: [ids.draftNamed, ids.draftPlain] } } });
  await prisma.submission.deleteMany({ where: { id: { in: [ids.draftNamed, ids.draftPlain] } } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: { in: [ids.named, ids.plain] } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZPOS", name: "School of Officer Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZPOS-A", name: "Department of Officers", schoolId: ids.school } });
  const person = (id: string, role: ApiUser["role"], extra: object = {}) => ({ id, email: `${id}@babcock.edu.ng`, firstName: "Zpo", lastName: id.replace("zpo-", ""), role, ...extra });
  await prisma.user.createMany({
    data: [
      // The programme officer belongs to no school: DAP names them per programme.
      person(ids.officer, "ADMIN", { title: "Mr.", whatsapp: "+2348106118485" }),
      person(ids.schoolOfficer, "ADMIN", { schoolId: ids.school }),
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" })),
    skipDuplicates: true,
  });
  await prisma.programme.createMany({
    data: [
      { id: ids.named, code: "ZPOS-A-NAM", name: "Named Studies", departmentId: ids.dept, duration: 4, dapOfficerId: ids.officer },
      { id: ids.plain, code: "ZPOS-A-PLN", name: "Plain Studies", departmentId: ids.dept, duration: 4 },
    ],
  });
  await prisma.reviewCycle.create({
    data: { id: ids.cycle, name: "Officer test cycle", createdById: ids.super, startedAt: new Date("2102-01-01T00:00:00Z") },
  });
  // Both drafts waiting for vetting, given to nobody yet.
  for (const [id, programmeId] of [
    [ids.draftNamed, ids.named],
    [ids.draftPlain, ids.plain],
  ]) {
    await prisma.submission.create({
      data: { id, title: id, programmeId, cycleId: ids.cycle, createdById: ids.hod, currentPhase: 3, status: "IN_REVIEW" },
    });
  }
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

describe("D1: the officer in charge of each programme", () => {
  it("names the programme's officer, and the school's for a programme with none", async () => {
    expect(await officerForProgramme(ids.named)).toMatchObject({ id: ids.officer, name: "Mr. Zpo officer", programmes: ["Named Studies"] });
    expect(await officerForProgramme(ids.plain)).toMatchObject({ id: ids.schoolOfficer });
    // A Head whose programmes have different officers sees both, each with their programmes.
    const officers = await dapOfficersForUser(apiUser(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }));
    expect(officers.map((officer) => [officer.id, officer.programmes])).toEqual([
      [ids.officer, ["Named Studies"]],
      [ids.schoolOfficer, ["Plain Studies"]],
    ]);
    authState.userId = ids.hod;
    const help = await (await readHelp()).json();
    expect(help.officers).toHaveLength(2);
    expect(help.officer).toMatchObject({ email: `${ids.officer}@babcock.edu.ng`, whatsapp: "+2348106118485" });
  });

  it("sends Ask DAP and the vetting queue to the programme's officer", async () => {
    const question = await askDap(ids.draftNamed, ids.hod, { section: "overview", question: "Who checks our mission statement?" });
    expect((await prisma.dapQuestion.findUniqueOrThrow({ where: { id: question.id } })).officerId).toBe(ids.officer);
    const other = await askDap(ids.draftPlain, ids.hod, { section: "overview", question: "And for the other programme?" });
    expect((await prisma.dapQuestion.findUniqueOrThrow({ where: { id: other.id } })).officerId).toBe(ids.schoolOfficer);

    // The desk: the officer sees the programmes they are in charge of, not the school's others.
    const desk = await waitingWorkFor(apiUser(ids.officer, "ADMIN"));
    const vetting = desk.filter((item) => item.href.startsWith("/submissions/"));
    expect(vetting.map((item) => item.programme)).toEqual(["Named Studies"]);

    await prisma.$transaction((tx) => assignOnArrival(tx, ids.draftNamed));
    await prisma.$transaction((tx) => assignOnArrival(tx, ids.draftPlain));
    const assigned = await prisma.submission.findMany({ where: { id: { in: [ids.draftNamed, ids.draftPlain] } }, select: { id: true, vettingOfficerId: true }, orderBy: { id: "asc" } });
    expect(assigned).toEqual([
      { id: ids.draftNamed, vettingOfficerId: ids.officer },
      { id: ids.draftPlain, vettingOfficerId: ids.schoolOfficer },
    ]);
  });

  it("falls back to the school's officer once the named one is switched off", async () => {
    await prisma.user.update({ where: { id: ids.officer }, data: { isActive: false } });
    expect(await officerForProgramme(ids.named)).toMatchObject({ id: ids.schoolOfficer });
    await prisma.user.update({ where: { id: ids.officer }, data: { isActive: true } });
  });
});
