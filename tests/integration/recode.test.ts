import { afterAll, beforeAll, describe, expect, it } from "vitest";

// R1 (B18, B6): Registry code corrections. Uses its own ids (zrc-...).

import prisma from "@/lib/prisma";
import { applyRecode, planRecode } from "@/lib/courses/recode";

const ids = {
  school: "zrc-school",
  sci: "zrc-dept-sci",
  com: "zrc-dept-com",
  chem: "zrc-prog-chem",
  media: "zrc-prog-media",
  cycle: "zrc-cycle",
  archived: "zrc-cycle-old",
  chemDraft: "zrc-draft-chem",
  mediaDraft: "zrc-draft-media",
  oldDraft: "zrc-draft-old",
  admin: "zrc-admin",
  shared: "zrc-mc-shared",
  chemOwn: "zrc-mc-chem",
  orphan: "zrc-mc-orphan",
};
const codes = ["ZRM 211", "ZRM 360", "ZRD 211", "ZRD 360", "ZRA 101"];

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { actorId: ids.admin } });
  await prisma.courseDescription.deleteMany({ where: { course: { submissionId: { in: [ids.chemDraft, ids.mediaDraft, ids.oldDraft] } } } });
  await prisma.course.deleteMany({ where: { submissionId: { in: [ids.chemDraft, ids.mediaDraft, ids.oldDraft] } } });
  await prisma.submission.deleteMany({ where: { id: { in: [ids.chemDraft, ids.mediaDraft, ids.oldDraft] } } });
  await prisma.reviewCycle.deleteMany({ where: { id: { in: [ids.cycle, ids.archived] } } });
  await prisma.programmeCourse.deleteMany({ where: { programmeId: { in: [ids.chem, ids.media] } } });
  await prisma.masterCourse.deleteMany({ where: { code: { in: codes } } });
  await prisma.programme.deleteMany({ where: { id: { in: [ids.chem, ids.media] } } });
  await prisma.user.deleteMany({ where: { id: ids.admin } });
  await prisma.department.deleteMany({ where: { id: { in: [ids.sci, ids.com] } } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZRCS", name: "School of Recode Tests" } });
  await prisma.department.createMany({
    data: [
      { id: ids.sci, code: "ZRCS-SCI", name: "Department of Sciences", schoolId: ids.school },
      { id: ids.com, code: "ZRCS-COM", name: "Department of Media", schoolId: ids.school },
    ],
  });
  await prisma.user.create({ data: { id: ids.admin, email: "zrc-admin@babcock.edu.ng", firstName: "Zrc", lastName: "Admin", role: "SUPER_ADMIN" } });
  await prisma.programme.createMany({
    data: [
      { id: ids.chem, code: "ZRCS-SCI-MDC", name: "Medicinal Tests", departmentId: ids.sci, duration: 4 },
      { id: ids.media, code: "ZRCS-COM-MCM", name: "Media Tests", departmentId: ids.com, duration: 4 },
    ],
  });
  // ZRM 211 is the media department's course; the chemistry draft points at it by mistake.
  await prisma.masterCourse.createMany({
    data: [
      { id: ids.shared, code: "ZRM 211", title: "Screenwriting Basics", units: 2, level: 200, semester: 1, ownerDeptId: ids.com },
      { id: ids.chemOwn, code: "ZRM 360", title: "Industrial Training", units: 3, level: 300, semester: 1 },
      { id: ids.orphan, code: "ZRA 101", title: "Orphan Anatomy", units: 2, level: 100, semester: 1 },
    ],
  });
  await prisma.programmeCourse.createMany({
    data: [
      { programmeId: ids.chem, courseId: ids.shared },
      { programmeId: ids.media, courseId: ids.shared },
      { programmeId: ids.chem, courseId: ids.chemOwn },
    ],
  });
  await prisma.reviewCycle.createMany({
    data: [
      { id: ids.cycle, name: "Recode test cycle", createdById: ids.admin, startedAt: new Date("2103-01-01T00:00:00Z") },
      { id: ids.archived, name: "Recode old cycle", createdById: ids.admin, startedAt: new Date("2102-01-01T00:00:00Z"), archivedAt: new Date("2102-06-01T00:00:00Z") },
    ],
  });
  await prisma.submission.createMany({
    data: [
      { id: ids.chemDraft, title: "chem", programmeId: ids.chem, cycleId: ids.cycle, createdById: ids.admin },
      { id: ids.mediaDraft, title: "media", programmeId: ids.media, cycleId: ids.cycle, createdById: ids.admin },
      { id: ids.oldDraft, title: "old", programmeId: ids.chem, cycleId: ids.archived, createdById: ids.admin },
    ],
  });
  for (const [submissionId, masterCourseId, code, title, units] of [
    [ids.chemDraft, ids.shared, "ZRM 211", "Screenwriting Basics", 2],
    [ids.chemDraft, ids.chemOwn, "ZRM 360", "Industrial Training", 3],
    [ids.mediaDraft, ids.shared, "ZRM 211", "Screenwriting Basics", 2],
    [ids.oldDraft, ids.shared, "ZRM 211", "Screenwriting Basics", 2],
  ] as const) {
    await prisma.course.create({
      data: { submissionId, masterCourseId, code, title, units, level: 200, semester: 1, description: { create: { courseContent: "Film scripts.", submission: { connect: { id: submissionId } } } } },
    });
  }
});

afterAll(cleanUp);

const input = {
  reason: "Test: the chemistry courses take their own prefix.",
  renames: [{ from: "ZRM 360", to: "ZRD 360", owner: "ZRCS-SCI" }],
  relinks: [
    { programme: "ZRCS-SCI-MDC", from: "ZRM 211", to: { code: "ZRD 211", title: "Industrial Training", units: 1, level: 200, semester: 1, owner: "ZRCS-SCI" } },
  ],
  owners: [{ code: "ZRA 101", owner: "ZRCS-SCI" }],
};

describe("Registry code corrections (R1)", () => {
  it("plans only the named programme's rows, outside archived cycles", async () => {
    const plan = await planRecode(input);
    expect(plan.problems).toEqual([]);
    expect(plan.relinks[0].rows.map((row) => row.submissionId)).toEqual([ids.chemDraft]);
    expect(plan.renames[0].rows.map((row) => row.submissionId)).toEqual([ids.chemDraft]);
    expect(plan.owners.map((item) => item.course.code)).toEqual(["ZRA 101"]);
  });

  it("moves the programme's row to its own course and leaves the other department's draft alone", async () => {
    const counts = await applyRecode(prisma, await planRecode(input), { actorId: ids.admin });
    expect(counts).toMatchObject({ renamed: 1, rowsRenamed: 1, created: 1, rowsMoved: 1, descriptionsRemoved: 1, linksMoved: 1, owned: 1 });

    const chem = await prisma.course.findMany({ where: { submissionId: ids.chemDraft }, include: { description: true, masterCourse: true }, orderBy: { code: "asc" } });
    expect(chem.map((row) => [row.code, row.title, row.units, row.masterCourse?.code, Boolean(row.description)])).toEqual([
      // The draft already has an "Industrial Training": the moved row takes its code in brackets.
      ["ZRD 211", "Industrial Training (ZRD 211)", 1, "ZRD 211", false],
      ["ZRD 360", "Industrial Training", 3, "ZRD 360", true],
    ]);
    const media = await prisma.course.findFirstOrThrow({ where: { submissionId: ids.mediaDraft }, include: { description: true } });
    expect([media.code, media.masterCourseId, media.description?.courseContent]).toEqual(["ZRM 211", ids.shared, "Film scripts."]);
    const old = await prisma.course.findFirstOrThrow({ where: { submissionId: ids.oldDraft } });
    expect([old.code, old.masterCourseId]).toEqual(["ZRM 211", ids.shared]);

    const links = await prisma.programmeCourse.findMany({ where: { programmeId: { in: [ids.chem, ids.media] } }, include: { course: { select: { code: true } } } });
    expect(links.map((link) => `${link.programmeId === ids.chem ? "chem" : "media"}:${link.course.code}`).sort()).toEqual(["chem:ZRD 211", "chem:ZRD 360", "media:ZRM 211"]);
    const renamed = await prisma.masterCourse.findUniqueOrThrow({ where: { id: ids.chemOwn } });
    expect([renamed.code, renamed.ownerDeptId]).toEqual(["ZRD 360", ids.sci]);
    expect((await prisma.masterCourse.findUniqueOrThrow({ where: { id: ids.orphan } })).ownerDeptId).toBe(ids.sci);
    expect(await prisma.activityLog.count({ where: { actorId: ids.admin, action: "REGISTRY_CODES_CORRECTED" } })).toBe(1);
  });

  it("refuses a new code another course already has, and an owner that is already set", async () => {
    const taken = await planRecode({ reason: "Test", renames: [{ from: "ZRD 360", to: "ZRM 211" }] });
    expect(taken.problems).toEqual(["ZRM 211 is already ZRM 211 (Screenwriting Basics); ZRD 360 cannot take it."]);
    await expect(applyRecode(prisma, taken, { actorId: ids.admin })).rejects.toThrow(/problems/);
    const owned = await planRecode({ reason: "Test", owners: [{ code: "ZRM 211", owner: "ZRCS-SCI" }] });
    expect(owned.problems).toEqual(["ZRM 211 already belongs to ZRCS-COM; an owner that is set is not changed here."]);
  });
});
