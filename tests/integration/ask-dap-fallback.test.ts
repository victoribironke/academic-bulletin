import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// DAP, December 4, 2026 (test P-05): in the simulation the four officers DAP
// named for the programmes serve as Heads, and no admin is linked to a school,
// so an Ask DAP question had no officer and no email went anywhere. A question
// with no officer in charge now goes to Academic Planning. Uses its own ids (zad-...).

const mail = vi.hoisted(() => ({ sent: [] as { to: string[]; subject: string; text: string }[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/email/resend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/resend")>()),
  isEmailConfigured: () => true,
  sendEmail: vi.fn(async (message: { to: string[]; subject: string; text: string }) => {
    mail.sent.push(message);
    return true;
  }),
}));

import prisma from "@/lib/prisma";
import { askDap } from "@/lib/help/ask-dap";
import { academicPlanningInbox } from "@/lib/people/officers";

const ids = {
  school: "zad-school",
  dept: "zad-dept",
  programme: "zad-prog",
  // DAP named this officer for the programme; for the simulation they are a Head.
  namedNowHead: "zad-named-now-head",
  admin: "zad-admin",
  offAdmin: "zad-off-admin",
  hod: "zad-hod",
  super: "zad-super",
  cycle: "zad-cycle",
  draft: "zad-draft",
};
const users = [ids.namedNowHead, ids.admin, ids.offAdmin, ids.hod, ids.super];
const email = (id: string) => `${id}@babcock.edu.ng`;

async function cleanUp() {
  await prisma.dapQuestion.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: ids.draft }] } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZADS", name: "School of Unassigned Questions" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZADS-A", name: "Department of Questions", schoolId: ids.school } });
  const person = (id: string, role: "ADMIN" | "HOD" | "SUPER_ADMIN", extra: object = {}) => ({
    id,
    email: email(id),
    firstName: "Zad",
    lastName: id.replace("zad-", ""),
    role,
    ...extra,
  });
  await prisma.user.createMany({
    data: [
      person(ids.namedNowHead, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      // Academic Planning admins belong to no school, as on live.
      person(ids.admin, "ADMIN"),
      person(ids.offAdmin, "ADMIN", { isActive: false }),
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.programme.create({
    data: { id: ids.programme, code: "ZADS-A-QST", name: "Question Studies", departmentId: ids.dept, duration: 4, dapOfficerId: ids.namedNowHead },
  });
  await prisma.reviewCycle.create({
    data: { id: ids.cycle, name: "Unassigned question cycle", createdById: ids.super, startedAt: new Date("2103-01-01T00:00:00Z") },
  });
  await prisma.submission.create({
    data: { id: ids.draft, title: ids.draft, programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.hod, currentPhase: 1, status: "DRAFT" },
  });
});

afterEach(() => {
  mail.sent = [];
});

afterAll(async () => {
  await cleanUp();
});

describe("Ask DAP with no officer in charge (P-05)", () => {
  it("sends the question to every active Academic Planning admin, never to no one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const question = await askDap(ids.draft, ids.hod, { section: "overview", question: "Who checks our mission statement?" });

    // Saved with no officer; DAP's inbox lists it for everyone in Academic Planning.
    expect(question.officer).toBeNull();
    expect((await prisma.dapQuestion.findUniqueOrThrow({ where: { id: question.id } })).officerId).toBeNull();

    expect(mail.sent).toHaveLength(1);
    const [message] = mail.sent;
    expect(message.subject).toBe("Question about Question Studies");
    expect(message.to).toContain(email(ids.admin));
    // Not the named officer who is now a Head, not a switched-off admin, not a Super Admin while admins exist.
    expect(message.to).not.toContain(email(ids.namedNowHead));
    expect(message.to).not.toContain(email(ids.offAdmin));
    expect(message.to).not.toContain(email(ids.super));
    expect(message.text).toContain("No DAP officer is in charge of this programme, so it comes to Academic Planning.");
    expect(message.text).toContain("Who checks our mission statement?");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[ask-dap] No DAP officer is in charge of Question Studies"));
    warn.mockRestore();
  });

  it("still sends it to the named officer once they are back in Academic Planning", async () => {
    await prisma.user.update({ where: { id: ids.namedNowHead }, data: { role: "ADMIN", schoolId: null, departmentId: null } });
    const question = await askDap(ids.draft, ids.hod, { section: "overview", question: "And after the simulation?" });
    expect((await prisma.dapQuestion.findUniqueOrThrow({ where: { id: question.id } })).officerId).toBe(ids.namedNowHead);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toEqual([email(ids.namedNowHead)]);
    await prisma.user.update({ where: { id: ids.namedNowHead }, data: { role: "HOD", schoolId: ids.school, departmentId: ids.dept } });
  });

  it("lists the active admins as Academic Planning", async () => {
    const inbox = await academicPlanningInbox();
    expect(inbox.map((person) => person.id)).toContain(ids.admin);
    expect(inbox.map((person) => person.id)).not.toContain(ids.offAdmin);
  });
});
