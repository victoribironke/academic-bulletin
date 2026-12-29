import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { after, NextRequest, NextResponse } from "next/server";

const authState = vi.hoisted(() => ({
  userId: null as string | null,
  // This sign-in's id. Unset, each user gets "session-<id>", which the
  // beforeEach below marks as having passed two-step verification for admins.
  sessionId: undefined as string | null | undefined,
  mfa: "verified" as "none" | "pending" | "verified",
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// after() needs a real request scope; workflow emails aren't under test here.
// D4: a Super Administrator acting outside their own phase gives a reason.
// Helpers send this one; the "phase overrides (D4)" tests check the refusals.
const SUPER_ADMIN_OVERRIDE = { reason: "Test: Super Administrator acting outside their own phase." };
const overrideFor = (userId: string) => (userId === "test-super" ? { override: SUPER_ADMIN_OVERRIDE } : {});
// D6: an approval at School Board Harmonisation records the meeting date and
// minute reference. Helpers send one with every Approve (other phases ignore
// the date, and a test's own reference wins); the D6 tests check refusals.
const SCHOOL_BOARD_RECORD = {
  meetingDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date()),
  reference: "SB/TEST/01",
};
const schoolBoardFor = (action: string) =>
  action === "APPROVE"
    ? { ...SCHOOL_BOARD_RECORD, signOffOverride: SIGN_OFF_OVERRIDE }
    : action === "REJECT" || action === "RETURN"
      ? { revisionItems: REVISION_ITEMS }
      : {};
// R5: these test drafts reach Approve for Senate with no Head or Dean to sign
// off, so DAP gives a reason (other phases ignore it; final-sign-off.test.ts
// covers the sign-off itself).
const SIGN_OFF_OVERRIDE = { reason: "Test: no Head or Dean signs off these test drafts." };
// D7 and N2: a send-back to the department carries revision items; other
// phases ignore them.
const REVISION_ITEMS = [{ section: "overview", field: "Mission", note: "Please revise the mission statement." }];
// N1: Approve to Consolidation needs the vetting checklist complete.
const VETTED_CHECKLIST = Object.fromEntries(
  ["policy", "grace", "curriculum", "innovation", "local", "benchmarking"].map((key) => [key, { status: "OK", note: "" }]),
);
const vet = (submissionId: string) =>
  prisma.vettingReview.upsert({
    where: { submissionId },
    create: { submissionId, checklist: VETTED_CHECKLIST },
    update: { checklist: VETTED_CHECKLIST },
  });
// N2: Verify to Consolidation needs every item of the request verified.
const verifyItems = (submissionId: string) =>
  prisma.comment.updateMany({ where: { submissionId, type: "REVISION" }, data: { status: "RESOLVED", verifiedAt: new Date() } });

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

// The signed-in user comes from Auth.js; tests set it through authState.
vi.mock("@/auth", () => {
  const access = () =>
    authState.userId
      ? {
          userId: authState.userId,
          sessionId:
            authState.sessionId === undefined ? `session-${authState.userId}` : authState.sessionId,
          mfa: authState.mfa,
        }
      : null;
  return {
    auth: async () => (authState.userId ? { user: { id: authState.userId } } : null),
    getSessionAccess: async () => access(),
    getSessionUserId: async () => {
      const current = access();
      return current && current.mfa !== "pending" ? current.userId : null;
    },
    signIn: vi.fn(),
    signOut: vi.fn(),
    handlers: {},
  };
});

import prisma from "@/lib/prisma";
import { NO_ACCESS } from "@/lib/messages";
import {
  canAccessDepartment,
  canReadSubmission,
  canViewSubmission,
  canWriteSubmission,
  getApiUser,
  requireApiUser,
} from "@/lib/api-auth";
import { POST as createSchool } from "@/app/api/schools/route";
import { DELETE as deleteSchool } from "@/app/api/schools/[id]/route";
import { DELETE as deleteDepartment } from "@/app/api/departments/[id]/route";
import { DELETE as deleteProgramme } from "@/app/api/programmes/[id]/route";
import { DELETE as deleteUser, PATCH as updateUser } from "@/app/api/users/[id]/route";
import { adminCreateUser } from "@/app/actions/admin";
import { GET as listCourses, POST as createCourseRow } from "@/app/api/courses/route";
import { POST as transitionSubmission } from "@/app/api/submissions/[id]/transition/route";
import { getSubmissionWorkflow } from "@/lib/submissions/phase-owners";
import { PHILOSOPHY_GRACE_MESSAGE } from "@/lib/submissions/grace-gate";
import {
  DELETE as deleteSubmission,
  GET as getSubmission,
  PUT as updateSubmission,
} from "@/app/api/submissions/[id]/route";
import { GET as listComments, POST as createComment } from "@/app/api/submissions/[id]/comments/route";
import { POST as checkGrace } from "@/app/api/grace-check/route";
import { POST as processGraceQueue } from "@/app/api/grace-check/process/route";
import { GET as readGraceProgress } from "@/app/api/grace-check/progress/route";
import { AI_RATE_LIMITS, pruneRateLimits, takeRateLimit } from "@/lib/rate-limit";
import { GRACE_RUBRIC_VERSION } from "@/lib/grace";
import { GET as listMasterCourses } from "@/app/api/master-courses/route";
import {
  DELETE as deleteMasterCourse,
  PATCH as updateMasterCourse,
} from "@/app/api/master-courses/[id]/route";
import { canExportBulletin } from "@/lib/bulletin/access";
import { sendDailyDigests, sendMoveEmailsNow } from "@/lib/email/notifications";
import { getCcmasCatalogueSummary, syncCcmasCatalogue } from "@/lib/courses/ccmas-catalogue";
import { recordActivity } from "@/lib/activity-log";
import { GET as getCurrentUser } from "@/app/api/users/me/route";
import { POST as bulkImportStaff } from "@/app/api/staff/bulk/route";
import { GET as listStaff, POST as createStaff } from "@/app/api/staff/route";
import { DELETE as deleteStaff, PATCH as updateStaff } from "@/app/api/staff/[id]/route";
import { DELETE as deleteCourseRow, PATCH as updateCourseRow } from "@/app/api/courses/[id]/route";
import { DELETE as deleteComment } from "@/app/api/submissions/[id]/comments/[commentId]/route";
import { DELETE as deleteCycle, PUT as updateCycle } from "@/app/api/cycles/[id]/route";
import { GET as listCycles } from "@/app/api/cycles/route";
import { GET as readCycleArchive, POST as archiveCycleRoute } from "@/app/api/cycles/[id]/archive/route";
import { POST as restoreCycleRoute } from "@/app/api/cycles/[id]/restore/route";
import { openCycle, planOpenCycle } from "@/lib/cycles/open";
import { GET as readPolicyRoute, POST as uploadPolicyRoute } from "@/app/api/policy/route";
import { BUILT_IN_POLICY_ID } from "@/lib/policy/library";
import { GET as readHelpDetails } from "@/app/api/help/route";
import { GET as readWaitingWork } from "@/app/api/desk/waiting/route";
import { GET as readRegistryReport } from "@/app/api/reports/registry/route";
import { GET as listArchive } from "@/app/api/archive/route";
import { POST as restoreArchived } from "@/app/api/archive/[id]/restore/route";
import { DELETE as removeArchived } from "@/app/api/archive/[id]/route";
import { DELETE as deleteCourseRows } from "@/app/api/courses/bulk/route";
import { confirmCourseList as confirmCourseListNow } from "@/lib/courses/course-list";
import { GET as readSectionMarks } from "@/app/api/submissions/[id]/sections/route";
import { GET as readChecks, POST as acceptCheck } from "@/app/api/submissions/[id]/checks/route";
import { GET as listElectiveGroups, POST as addElectiveGroup } from "@/app/api/submissions/[id]/elective-groups/route";
import { DELETE as removeElectiveGroup, PATCH as changeElectiveGroup } from "@/app/api/submissions/[id]/elective-groups/[groupId]/route";
import { GET as readCreditSummary } from "@/app/api/submissions/[id]/credit-summary/route";
import { GET as readLeaders, PATCH as saveLeader } from "@/app/api/submissions/[id]/leaders/route";
import { POST as undoDelete } from "@/app/api/archive/undo/route";
import { GET as listCopyTargets, POST as copySection } from "@/app/api/submissions/[id]/copy-section/route";
import { POST as askHelper } from "@/app/api/submissions/[id]/assistant/route";
import { GET as readAssignments, PATCH as decideAssignmentRoute, POST as assignCourseRoute } from "@/app/api/submissions/[id]/assignments/route";
import { POST as addLecturer } from "@/app/api/lecturers/route";
import { POST as nameCommitteeMember } from "@/app/api/committee/route";
import { GET as myCourses } from "@/app/api/lecturer/courses/route";
import { POST as markCourseReady } from "@/app/api/lecturer/courses/[assignmentId]/ready/route";
import { PUT as saveCourseDescription } from "@/app/api/courses/[id]/description/route";
import { POST as aiFirstDraft } from "@/app/api/courses/[id]/ai-draft/route";
import { DELETE as takeBackExemption, POST as grantExemption } from "@/app/api/courses/[id]/grace-exemption/route";
import { GET as readDraftQuestions, POST as askDapRoute } from "@/app/api/submissions/[id]/questions/route";
import { GET as readDapInbox } from "@/app/api/dap-questions/route";
import { PATCH as answerDapQuestion } from "@/app/api/dap-questions/[id]/route";
import { DELETE as removeCalendarEntry, GET as readCalendarSettings, POST as changeCalendar } from "@/app/api/cycles/[id]/calendar/route";
import { GET as readAgent, POST as controlAgent } from "@/app/api/agent/route";
import { planDay, prepareDay, sendDue } from "@/lib/agent/run";
import { GET as readCourseList, POST as confirmCourseListRoute } from "@/app/api/submissions/[id]/course-list/route";
import { POST as askCourseChange } from "@/app/api/submissions/[id]/course-list/requests/route";
import { GET as listCourseRequests } from "@/app/api/course-change-requests/route";
import { PATCH as answerCourseRequest } from "@/app/api/course-change-requests/[id]/route";
import { confirmationMatches } from "@/lib/archive";
import { GET as readStoredFile } from "@/app/api/files/[...key]/route";
import { POST as uploadStaffPhoto } from "@/app/api/staff/[id]/image/route";
import { POST as uploadSubmissionPhoto } from "@/app/api/submissions/[id]/image/route";
import {
  DELETE as deleteSignInException,
  PUT as putSignInException,
} from "@/app/api/users/[id]/sign-in-exception/route";
import sharp from "sharp";
import { POST as startTwoStepSetup } from "@/app/api/mfa/setup/route";
import { POST as confirmTwoStepSetup } from "@/app/api/mfa/setup/confirm/route";
import { POST as verifyTwoStepCode } from "@/app/api/mfa/verify/route";
import { POST as renewRecoveryCodes } from "@/app/api/mfa/recovery-codes/route";
import { GET as readTwoStepStatus } from "@/app/api/mfa/status/route";
import { DELETE as resetTwoStep } from "@/app/api/users/[id]/mfa/route";
import { GET as listFullUsers } from "@/app/api/users/full/route";
import { base32Decode, totpCode, totpStep } from "@/lib/mfa/totp";
import { MFA_SESSION_MS } from "@/lib/mfa/policy";
import { POST as bulkImportCourses } from "@/app/api/courses/bulk/route";
import { POST as bulkImportMasterCourses } from "@/app/api/master-courses/bulk/route";
import { GET as listSubmissions } from "@/app/api/submissions/route";
import { GET as listActivities } from "@/app/api/activity-log/route";
import { GET as getDashboardStats } from "@/app/api/dashboard/stats/route";
import { courseGraceContentHash } from "@/lib/courses/grace-compliance";
import { preloadRegistryCoursesForSubmission } from "@/lib/courses/gst-pool";
import { GENERAL_EDUCATION_BLOCK, isGeneralEducationCode } from "@/lib/courses/general-education";
import { titleKey, uniqueTitle } from "@/lib/courses/unique-title";
import {
  applyCourseStructure,
  keepRegistryLinksOut,
  loadRegistryCourses,
  planCourseStructure,
  registryLinksOutside,
} from "@/lib/courses/course-structure";
import { GET as getDeadlines } from "@/app/api/calendar/desk/route";
import { type CalendarSettings, applyCalendarSettings } from "@/lib/calendar/settings";
import { type RosterRow, applyRoster, planRoster } from "@/lib/people/roster";
import { sendDueInvitations, sendInvitation } from "@/lib/people/invitations";
import { passWithRememberedDevice, withRememberedDevice } from "@/lib/mfa/server";
import { TRUSTED_DEVICE_COOKIE, rememberDevice } from "@/lib/mfa/trusted-device";
import { resetTwoStepVerification } from "@/lib/mfa/reset";
import { loadCodeLookups } from "@/lib/units/code-aliases";
import { RECHECK_MS, allowGoogleSignIn, refreshSessionToken } from "@/lib/auth-callbacks";
import { philosophyGraceHash } from "@/lib/submissions/submit-readiness";
import { DEFAULT_PHASE_OWNERS } from "@/lib/submissions/workflow";
import { bulletinContentHash } from "@/lib/submissions/ledger";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client as PgClient } from "pg";

const ids = {
  schoolA: "test-school-a",
  schoolB: "test-school-b",
  departmentA: "test-department-a",
  departmentB: "test-department-b",
  programmeA: "test-programme-a",
  programmeB: "test-programme-b",
  cycle: "test-cycle",
  submission: "test-submission",
  super: "test-super",
  admin: "test-admin",
  dean: "test-dean",
  hod: "test-hod",
  coordinator: "test-programme-coordinator",
  inactive: "test-inactive",
};

async function clearFixtures() {
  await prisma.archivedRecord.deleteMany({});
  await prisma.apiRateLimit.deleteMany({});
  await prisma.activityLog.deleteMany({});
  await prisma.courseDescription.deleteMany({});
  await prisma.graceAssessment.deleteMany({});
  await prisma.course.deleteMany({});
  await prisma.comment.deleteMany({});
  await prisma.phaseTransition.deleteMany({});
  await prisma.submissionContent.deleteMany({});
  await prisma.submission.deleteMany({});
  await prisma.reviewCycle.deleteMany({});
  await prisma.programmeCourse.deleteMany({});
  await prisma.masterCourse.deleteMany({});
  await prisma.staff.deleteMany({});
  await prisma.programme.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.department.deleteMany({});
  await prisma.school.deleteMany({});
}

beforeAll(async () => {
  await clearFixtures();

  await prisma.school.createMany({
    data: [
      { id: ids.schoolA, name: "Test School A", code: "TSA" },
      { id: ids.schoolB, name: "Test School B", code: "TSB" },
    ],
  });
  await prisma.department.createMany({
    data: [
      {
        id: ids.departmentA,
        name: "Test Department A",
        code: "TDA",
        schoolId: ids.schoolA,
      },
      {
        id: ids.departmentB,
        name: "Test Department B",
        code: "TDB",
        schoolId: ids.schoolB,
      },
    ],
  });
  await prisma.programme.createMany({
    data: [
      {
        id: ids.programmeA,
        name: "Test Programme A",
        code: "TPA",
        departmentId: ids.departmentA,
      },
      {
        id: ids.programmeB,
        name: "Test Programme B",
        code: "TPB",
        departmentId: ids.departmentB,
      },
    ],
  });
  await prisma.user.createMany({
    data: [
      {
        id: ids.super,
        email: `${ids.super}@babcock.edu.ng`,
        firstName: "Super",
        lastName: "Admin",
        role: "SUPER_ADMIN",
      },
      {
        id: ids.admin,
        email: `${ids.admin}@babcock.edu.ng`,
        firstName: "Academic",
        lastName: "Admin",
        role: "ADMIN",
      },
      {
        id: ids.dean,
        email: `${ids.dean}@babcock.edu.ng`,
        firstName: "Test",
        lastName: "Dean",
        role: "DEAN",
        schoolId: ids.schoolA,
      },
      {
        id: ids.hod,
        email: `${ids.hod}@babcock.edu.ng`,
        firstName: "Test",
        lastName: "Hod",
        role: "HOD",
        schoolId: ids.schoolA,
        departmentId: ids.departmentA,
      },
      {
        id: ids.coordinator,
        email: `${ids.coordinator}@babcock.edu.ng`,
        firstName: "Programme",
        lastName: "Coordinator",
        role: "PROGRAMME_COORDINATOR",
        schoolId: ids.schoolA,
        departmentId: ids.departmentA,
      },
      {
        id: ids.inactive,
        email: `${ids.inactive}@babcock.edu.ng`,
        firstName: "Inactive",
        lastName: "User",
        role: "HOD",
        isActive: false,
        departmentId: ids.departmentA,
      },
    ],
  });
  await prisma.userProgramme.create({
    data: { userId: ids.coordinator, programmeId: ids.programmeA },
  });
  await prisma.reviewCycle.create({
    data: {
      id: ids.cycle,
      name: "Test Cycle",
      createdById: ids.super,
    },
  });
  await prisma.submission.create({
    data: {
      id: ids.submission,
      title: "Test Submission",
      programmeId: ids.programmeA,
      createdById: ids.hod,
      cycleId: ids.cycle,
      status: "DRAFT",
    },
  });
});

beforeEach(async () => {
  authState.userId = null;
  authState.sessionId = undefined;
  authState.mfa = "verified";
  // Everyone acts only from a sign-in that passed two-step verification
  // (DEC18). Each person's default test session ("session-<id>") counts as
  // having passed.
  const admins = await prisma.user.findMany({ select: { id: true } });
  await prisma.mfaVerification.createMany({
    data: admins.map((admin) => ({
      userId: admin.id,
      sessionId: `session-${admin.id}`,
      method: "AUTHENTICATOR",
    })),
    skipDuplicates: true,
  });
  // Checks last 12 hours: a test that set its own time (launch day) must not
  // leave the default sessions expired for the tests after it.
  await prisma.mfaVerification.updateMany({
    where: { sessionId: { in: admins.map((admin) => `session-${admin.id}`) } },
    data: { verifiedAt: new Date() },
  });
});

afterAll(async () => {
  await clearFixtures();
  await prisma.$disconnect();
});

const readyPhilosophy = Array.from(
  { length: 160 },
  (_, index) => `principle${index + 1}`,
).join(" ");

/** A course with a GRACE-compliant description, as a finished draft has. */
async function addReadyCourse(
  submissionId: string,
  row: { code: string; title: string; units: number; level: number; semester: number | null },
) {
  // Each course's content is its own (V8), with three outcomes (V11).
  const stem = row.code === "RDY 101" ? "" : row.code.replace(/\W+/g, "").toLowerCase();
  const courseContent = Array.from(
    { length: 150 },
    (_, index) => `${stem}topic${index + 1}`,
  ).join(" ");
  const learningOutcomes = [
    "Explain the core ideas of the course",
    "Apply the methods of the course to real problems",
    "Evaluate the results of the course work",
  ];
  const course = await prisma.course.create({ data: { ...row, submissionId } });
  const contentHash = courseGraceContentHash({
    title: course.title,
    learningOutcomes,
    courseContent,
  })!;
  const result = { passed: true, scores: { G: 3, R: 3, A: 3, C: 3, E: 3 } };
  await prisma.graceAssessment.upsert({
    where: { contentHash },
    update: {},
    create: {
      contentHash,
      title: course.title,
      courseContent,
      learningOutcomes,
      status: "COMPLIANT",
      result,
      checkedAt: new Date(),
    },
  });
  await prisma.courseDescription.create({
    data: {
      courseId: course.id,
      submissionId,
      courseContent,
      learningOutcomes,
      graceContentHash: contentHash,
      graceStatus: "COMPLIANT",
      gracePass: true,
      graceResult: result,
      graceCheckedAt: new Date(),
    },
  });
  return course;
}

/** The Head confirms the course list as it now stands (V17). */
async function confirmReadyCourseList(submissionId: string) {
  await confirmCourseListNow(submissionId, ids.hod);
}

/**
 * Fills a draft with everything Submit requires (the R2
 * checks, Appendix A): the programme sections, both photos, a GRACE pass for
 * the saved philosophy, a staff member, a course of the programme's own in
 * each semester of each level (one of them RDY 101, unless the test brings
 * its own), the General Education block, every course in the Course
 * Registry with a GRACE-compliant description, and the course list
 * confirmed. The stated total units always match the courses on the draft.
 */
async function prepareDraftForSubmit(
  submissionId: string,
  options: { course?: boolean } = {},
) {
  const { programme } = await prisma.submission.findUniqueOrThrow({
    where: { id: submissionId },
    select: { programme: { select: { departmentId: true, department: { select: { schoolId: true } } } } },
  });
  const departmentId = programme.departmentId;
  // DAP, December 2, 2026: the Head has answered the SIWES question (no SIWES here).
  await prisma.submission.update({ where: { id: submissionId }, data: { offersSiwes: false } });
  // E4: the Dean and the Head, kept on the school and department records (V6).
  await prisma.school.update({
    where: { id: programme.department.schoolId },
    data: { deanTitle: "Prof.", deanName: "Dean Example", deanImageUrl: "/api/files/schools/dean.jpg" },
  });
  await prisma.department.update({
    where: { id: departmentId },
    data: { hodTitle: "Dr.", hodName: "Head Example", hodImageUrl: "/api/files/departments/hod.jpg" },
  });
  const staffId = departmentId === ids.departmentA ? "ready-staff-a" : `ready-staff-${departmentId}`;
  await prisma.staff.upsert({
    where: { id: staffId },
    update: {},
    create: {
      id: staffId,
      title: "DR",
      gender: "FEMALE",
      surname: "Example",
      firstName: "Ada",
      highestQualification: "PHD",
      academicRank: "SENIOR_LECTURER",
      departmentId,
    },
  });

  if (options.course !== false) {
    await addReadyCourse(submissionId, { code: "RDY 101", title: "Ready Course", units: 3, level: 100, semester: 1 });
  }
  const onDraft = await prisma.course.findMany({ where: { submissionId }, select: { code: true, title: true, units: true, level: true, semester: true } });
  const present = new Set(onDraft.map((course) => course.code));
  const titles = new Set(onDraft.map((course) => titleKey(course.title)));
  const add = async (row: { code: string; title: string; units: number; level: number; semester: number | null }) => {
    if (present.has(row.code)) return;
    const title = uniqueTitle(row.title, row.code, titles);
    titles.add(titleKey(title));
    present.add(row.code);
    onDraft.push({ ...row, title });
    await addReadyCourse(submissionId, { ...row, title });
  };
  // The General Education block for 100 to 400 level (V5).
  for (const item of GENERAL_EDUCATION_BLOCK.filter((course) => course.level <= 400)) {
    await add({ code: item.code, title: item.title, units: item.units, level: item.level, semester: item.semester });
  }
  // A final-level research project (V24).
  await add({ code: "RDY 490", title: "Research Project", units: 6, level: 400, semester: 2 });
  // A course of the programme's own each semester, bringing it to 18 credits (V2, V3).
  for (const level of [100, 200, 300, 400]) {
    for (const semester of [1, 2]) {
      for (const digit of [1, 3, 5]) {
        const carried = onDraft
          .filter((course) => course.level === level && course.semester === semester)
          .reduce((sum, course) => sum + course.units, 0);
        if (digit > 1 && carried >= 18) break;
        const code = `${level / 100}${digit}${semester}`;
        await add({ code: `RDY ${code}`, title: `Ready Course ${code}`, units: Math.min(12, Math.max(1, 18 - carried)), level, semester });
      }
    }
  }
  // Every course of the programme's own is in the Course Registry (V16).
  const own = await prisma.course.findMany({ where: { submissionId }, select: { code: true, title: true, units: true, level: true, semester: true } });
  for (const course of own.filter((item) => !isGeneralEducationCode(item.code))) {
    await prisma.masterCourse.upsert({
      where: { code: course.code },
      update: {},
      create: { ...course, ownerDeptId: departmentId },
    });
  }

  const { _sum } = await prisma.course.aggregate({
    where: { submissionId },
    _sum: { units: true },
  });
  const content = {
    philosophy: readyPhilosophy,
    philosophyGracePass: true,
    philosophyGrace: { passed: true, contentHash: philosophyGraceHash(readyPhilosophy) },
    mission: "To form graduates of character.",
    vision: "A leading programme.",
    utmeRequirements: "Five credit passes.",
    graduationRequirements: "Pass every required course.",
    minimumDuration: "4 years",
    minimumCGPA: 2.0,
    totalUnits: _sum.units ?? 0,
    programmeInfo: { deanImageUrl: "/api/files/dean.jpg", hodImageUrl: "/api/files/hod.jpg" },
    // The Summary of Changes, at least 50 words (V14).
    sectionG: {
      content: `<p>${Array.from({ length: 60 }, (_, index) => `change${index + 1}`).join(" ")}</p>`,
    },
  };
  await prisma.submissionContent.upsert({
    where: { submissionId },
    update: content,
    create: { submissionId, ...content },
  });
  await confirmReadyCourseList(submissionId);
}

describe("active account enforcement", () => {
  it("rejects missing and inactive sessions", async () => {
    expect((await requireApiUser()).ok).toBe(false);

    authState.userId = ids.inactive;
    expect(await getApiUser()).toBeNull();
    expect((await requireApiUser()).ok).toBe(false);
  });

  it("returns an active session user", async () => {
    authState.userId = ids.hod;
    const user = await getApiUser();
    expect(user).toMatchObject({ id: ids.hod, role: "HOD", isActive: true });
  });

  it("does not auto-assign a role to an unprovisioned auth account", async () => {
    authState.userId = "unknown-auth-user";

    const response = await getCurrentUser();
    expect(response.status).toBe(403);
    expect(
      await prisma.user.findUnique({ where: { id: "unknown-auth-user" } }),
    ).toBeNull();
  });
});

describe("academic-unit authorization", () => {
  it("scopes HOD and Dean access to their assigned units", async () => {
    authState.userId = ids.hod;
    const hod = (await getApiUser())!;
    expect(await canAccessDepartment(hod, ids.departmentA)).toBe(true);
    expect(await canAccessDepartment(hod, ids.departmentB)).toBe(false);
    expect(await canViewSubmission(hod, ids.submission)).toBe(true);

    authState.userId = ids.dean;
    const dean = (await getApiUser())!;
    expect(await canAccessDepartment(dean, ids.departmentA)).toBe(true);
    expect(await canAccessDepartment(dean, ids.departmentB)).toBe(false);
  });

  it("limits programme coordinators to their assigned programmes", async () => {
    authState.userId = ids.coordinator;
    const coordinator = (await getApiUser())!;

    expect(coordinator.programmeIds).toEqual([ids.programmeA]);
    expect(await canAccessDepartment(coordinator, ids.departmentA)).toBe(true);
    expect(await canAccessDepartment(coordinator, ids.departmentB)).toBe(false);
    expect(await canViewSubmission(coordinator, ids.submission)).toBe(true);
    expect(await canWriteSubmission(coordinator, ids.submission)).toBe(true);

    const outside = await prisma.submission.create({
      data: {
        title: "Coordinator Access Boundary",
        programmeId: ids.programmeB,
        createdById: ids.super,
        cycleId: ids.cycle,
        status: "DRAFT",
      },
    });
    try {
      expect(await canViewSubmission(coordinator, outside.id)).toBe(false);
      expect(await canWriteSubmission(coordinator, outside.id)).toBe(false);
    } finally {
      await prisma.submission.delete({ where: { id: outside.id } });
    }
  });

  it("scopes programme coordinator dashboard totals to assigned programmes", async () => {
    const outside = await prisma.submission.create({
      data: {
        title: "Outside Dashboard Scope",
        programmeId: ids.programmeB,
        createdById: ids.super,
        cycleId: ids.cycle,
        status: "DRAFT",
      },
    });
    authState.userId = ids.coordinator;
    try {
      const response = await getDashboardStats(
        new Request("http://localhost/api/dashboard/stats"),
      );
      expect(response.status).toBe(200);
      expect((await response.json()).submissions.total).toBe(1);
    } finally {
      await prisma.submission.delete({ where: { id: outside.id } });
    }
  });

  it("allows edits in draft and corrections-required states only", async () => {
    authState.userId = ids.hod;
    const hod = (await getApiUser())!;
    expect(await canWriteSubmission(hod, ids.submission)).toBe(true);

    await prisma.submission.update({
      where: { id: ids.submission },
      data: { status: "CORRECTIONS_REQUIRED" },
    });
    expect(await canWriteSubmission(hod, ids.submission)).toBe(true);

    await prisma.submission.update({
      where: { id: ids.submission },
      data: { status: "IN_REVIEW" },
    });
    expect(await canWriteSubmission(hod, ids.submission)).toBe(false);

    await prisma.submission.update({
      where: { id: ids.submission },
      data: { status: "DRAFT" },
    });
  });
});

describe("submission progress visibility", () => {
  it("includes content completion progress in the admin submissions list", async () => {
    authState.userId = ids.admin;

    await prisma.submissionContent.create({
      data: {
        submissionId: ids.submission,
        programmeInfo: {
          deanImageUrl: "https://example.edu/dean.jpg",
          hodImageUrl: "https://example.edu/hod.jpg",
        },
        philosophy: "A complete philosophy.",
        mission: "A complete mission.",
        vision: "A complete vision.",
        objectives: ["Develop capable graduates"],
        uniqueFeatures: ["Practice-led teaching"],
        employability: "Professional practice",
        utmeRequirements: "Five credits.",
        directEntryRequirements: "Direct entry requirements.",
        transferRequirements: "Transfer requirements.",
        minimumDuration: "4 years",
        graduationRequirements: "Complete the required credits.",
        minimumCGPA: 2.5,
        totalUnits: 154,
        sectionF: { content: "Programme regulations." },
        sectionG: { content: "Summary of changes." },
      },
    });
    const staff = await prisma.staff.create({
      data: {
        departmentId: ids.departmentA,
        title: "DR",
        gender: "FEMALE",
        surname: "Progress",
        firstName: "Tester",
        highestQualification: "PHD",
        academicRank: "LECTURER_I",
        type: "ACADEMIC",
      },
    });
    const course = await prisma.course.create({
      data: {
        submissionId: ids.submission,
        code: "TST 101",
        title: "Progress Testing",
        units: 2,
        semester: 1,
        level: 100,
        description: {
          create: {
            submissionId: ids.submission,
            learningOutcomes: ["Explain progress tracking"],
            courseContent: "Progress tracking fundamentals.",
          },
        },
      },
    });

    try {
      const response = await listSubmissions(
        new NextRequest(`http://localhost/api/submissions?cycleId=${ids.cycle}`),
      );
      expect(response.status).toBe(200);
      const submissions = await response.json();
      expect(submissions).toHaveLength(1);
      // G5: the course list counts once the Head confirms it.
      expect(submissions[0].progress).toMatchObject({
        percentage: 88,
        completedSections: 7,
        totalSections: 8,
      });
      await confirmCourseListNow(ids.submission, ids.hod);
      const confirmed = await (
        await listSubmissions(new NextRequest(`http://localhost/api/submissions?cycleId=${ids.cycle}`))
      ).json();
      expect(confirmed[0].progress).toMatchObject({
        percentage: 100,
        completedSections: 8,
        totalSections: 8,
      });
      expect(submissions[0].content).toBeUndefined();
      expect(submissions[0].courses).toBeUndefined();
    } finally {
      await prisma.courseListConfirmation.deleteMany({ where: { submissionId: ids.submission } });
      await prisma.courseDescription.deleteMany({ where: { courseId: course.id } });
      await prisma.course.delete({ where: { id: course.id } });
      await prisma.staff.delete({ where: { id: staff.id } });
      await prisma.submissionContent.delete({
        where: { submissionId: ids.submission },
      });
    }
  });
});

describe("route authorization", () => {
  it("blocks unauthenticated and non-admin school creation", async () => {
    const request = () =>
      new NextRequest("http://localhost/api/schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Blocked School", code: "BLK" }),
      });

    expect((await createSchool(request())).status).toBe(401);
    authState.userId = ids.hod;
    expect((await createSchool(request())).status).toBe(403);
  });

  it("allows an administrator to create a school", async () => {
    authState.userId = ids.super;
    const response = await createSchool(
      new NextRequest("http://localhost/api/schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Created School", code: "CRT" }),
      }),
    );
    expect(response.status).toBe(201);
    expect(await prisma.school.count({ where: { code: "CRT" } })).toBe(1);

    const activity = await prisma.activityLog.findFirst({
      where: { action: "SCHOOL_CREATED", actorId: ids.super },
    });
    expect(activity).toMatchObject({
      entityType: "SCHOOL",
      description: expect.stringContaining("Created School"),
    });

    const activityResponse = await listActivities(
      new NextRequest("http://localhost/api/activity-log?action=SCHOOL_CREATED"),
    );
    expect(activityResponse.status).toBe(200);
    expect((await activityResponse.json()).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "SCHOOL_CREATED" }),
      ]),
    );
  });

  it("deactivates a user, making API authentication fail", async () => {
    authState.userId = ids.super;
    const response = await updateUser(
      new NextRequest(`http://localhost/api/users/${ids.hod}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: ids.hod }) },
    );

    expect(response.status).toBe(200);
    expect(
      await prisma.user.findUnique({
        where: { id: ids.hod },
        select: { isActive: true },
      }),
    ).toEqual({ isActive: false });

    authState.userId = ids.hod;
    expect(await getApiUser()).toBeNull();

    authState.userId = ids.super;
    await updateUser(
      new NextRequest(`http://localhost/api/users/${ids.hod}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: true }),
      }),
      { params: Promise.resolve({ id: ids.hod }) },
    );
  });

  it("turns an existing user into a programme coordinator only with programmes", async () => {
    authState.userId = ids.super;
    const user = await prisma.user.create({
      data: {
        id: "test-existing-user",
        email: "existing.user@babcock.edu.ng",
        firstName: "Existing",
        lastName: "User",
        role: "HOD",
        departmentId: ids.departmentA,
      },
    });
    const patch = (body: object) =>
      updateUser(
        new NextRequest(`http://localhost/api/users/${user.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: user.id }) },
      );

    try {
      // No programmes chosen: refused, nothing changes.
      expect(
        (await patch({ role: "PROGRAMME_COORDINATOR", departmentId: ids.departmentA, programmeIds: [] }))
          .status,
      ).toBe(400);
      expect((await prisma.user.findUnique({ where: { id: user.id } }))?.role).toBe("HOD");

      // A school that doesn't own the department is still refused.
      expect(
        (
          await patch({
            role: "PROGRAMME_COORDINATOR",
            schoolId: ids.schoolB,
            departmentId: ids.departmentA,
            programmeIds: [ids.programmeA],
          })
        ).status,
      ).toBe(400);

      // No school sent (this account never had one): taken from the department.
      const response = await patch({
        role: "PROGRAMME_COORDINATOR",
        departmentId: ids.departmentA,
        programmeIds: [ids.programmeA],
      });
      expect(response.status).toBe(200);
      expect(
        await prisma.user.findUnique({
          where: { id: user.id },
          select: {
            role: true,
            schoolId: true,
            programmeAssignments: { select: { programmeId: true } },
          },
        }),
      ).toEqual({
        role: "PROGRAMME_COORDINATOR",
        schoolId: ids.schoolA,
        programmeAssignments: [{ programmeId: ids.programmeA }],
      });
    } finally {
      await prisma.userProgramme.deleteMany({ where: { userId: user.id } });
      await prisma.activityLog.deleteMany({ where: { entityId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it("lets the Super Administrator rename users and users rename themselves, but nothing more", async () => {
    const patch = (id: string, body: object) =>
      updateUser(
        new NextRequest(`http://localhost/api/users/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id }) },
      );

    // December 2, 2026: an Academic Planning officer may not rename anyone.
    authState.userId = ids.admin;
    expect((await patch(ids.hod, { firstName: "Refused" })).status).toBe(403);

    // The Super Administrator renames an HOD; spelling is kept as typed.
    authState.userId = ids.super;
    const renamed = await patch(ids.hod, { firstName: "  Seun ", lastName: "McDonald-O'Neil" });
    expect(renamed.status).toBe(200);
    expect(
      await prisma.user.findUnique({
        where: { id: ids.hod },
        select: { firstName: true, lastName: true },
      }),
    ).toEqual({ firstName: "Seun", lastName: "McDonald-O'Neil" });

    // Empty names are rejected.
    expect((await patch(ids.hod, { firstName: "   " })).status).toBe(400);

    // An HOD can fix their own name, but can't change anyone else's
    // or anything else about themselves.
    authState.userId = ids.hod;
    expect((await patch(ids.hod, { firstName: "Test" , lastName: "Hod" })).status).toBe(200);
    expect((await patch(ids.dean, { firstName: "Changed" })).status).toBe(403);
    expect((await patch(ids.hod, { firstName: "Test", role: "ADMIN" })).status).toBe(403);
  });

  it("deletes users without history and refuses those with history", async () => {
    const del = (id: string, confirm?: string) =>
      deleteUser(
        new NextRequest(`http://localhost/api/users/${id}`, {
          method: "DELETE",
          ...(confirm !== undefined && { body: JSON.stringify({ confirm }) }),
        }),
        { params: Promise.resolve({ id }) },
      );

    await prisma.user.create({
      data: {
        id: "test-to-delete",
        email: "test-to-delete@example.edu",
        firstName: "Temporary",
        lastName: "Person",
        role: "HOD",
        departmentId: ids.departmentA,
        schoolId: ids.schoolA,
      },
    });

    // Only Super Admins may delete.
    authState.userId = ids.admin;
    expect((await del("test-to-delete")).status).toBe(403);

    authState.userId = ids.super;
    // Not yourself.
    expect((await del(ids.super)).status).toBe(403);
    // Not someone who created a submission: deactivate them instead.
    expect((await del(ids.hod)).status).toBe(409);
    expect(await prisma.user.findUnique({ where: { id: ids.hod } })).not.toBeNull();

    // Someone with no history is removed, once DELETE is typed (Q7).
    const unconfirmed = await del("test-to-delete");
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.json()).toMatchObject({
      code: "CONFIRMATION_REQUIRED",
      confirmText: "DELETE",
    });
    // Their email is no longer what is asked for.
    expect((await del("test-to-delete", "test-to-delete@example.edu")).status).toBe(400);
    expect(await prisma.user.count({ where: { id: "test-to-delete" } })).toBe(1);
    expect((await del("test-to-delete", " delete ")).status).toBe(200);
    expect(await prisma.user.findUnique({ where: { id: "test-to-delete" } })).toBeNull();
  });

  it("creates one role and sends login instructions by email", async () => {
    authState.userId = ids.super;
    const form = new FormData();
    form.set("firstName", "Invited");
    form.set("lastName", "User");
    form.set("email", "INVITED.USER@example.edu");
    form.set("role", "DEAN");
    form.set("schoolId", ids.schoolA);
    form.set("departmentId", "none");

    const result = await adminCreateUser(null, form);
    expect(result).toEqual({
      success: true,
      email: "invited.user@example.edu",
      // Resend isn't configured in tests, so no access email goes out.
      emailSent: false,
      // Not a babcock.edu.ng address, so it needs a sign-in exception.
      needsSignInException: true,
    });
    // Only the user record is created; a Google sign-in with the same email
    // is matched to it.
    expect(
      await prisma.user.findUnique({
        where: { email: "invited.user@example.edu" },
        select: { role: true, schoolId: true, departmentId: true },
      }),
    ).toEqual({
      role: "DEAN",
      schoolId: ids.schoolA,
      departmentId: null,
    });
  });

  it("creates a programme coordinator with explicit programme assignments", async () => {
    authState.userId = ids.super;
    const form = new FormData();
    form.set("firstName", "Second");
    form.set("lastName", "Coordinator");
    form.set("email", "second.coordinator@example.edu");
    form.set("role", "PROGRAMME_COORDINATOR");
    form.set("schoolId", ids.schoolA);
    form.set("departmentId", ids.departmentA);
    form.append("programmeIds", ids.programmeA);

    const result = await adminCreateUser(null, form);
    expect(result).toMatchObject({ success: true });
    expect(
      await prisma.user.findUnique({
        where: { email: "second.coordinator@example.edu" },
        include: { programmeAssignments: true },
      }),
    ).toMatchObject({
      role: "PROGRAMME_COORDINATOR",
      departmentId: ids.departmentA,
      programmeAssignments: [
        expect.objectContaining({ programmeId: ids.programmeA }),
      ],
    });
  });

  it("returns every persisted course-detail field", async () => {
    authState.userId = ids.hod;
    const course = await prisma.course.create({
      data: {
        code: "TST 101",
        title: "Test Course",
        units: 3,
        semester: 1,
        level: 100,
        submissionId: ids.submission,
      },
    });
    const learningOutcomes = ["Test an outcome"];
    const courseContent = "Detailed course content";
    const contentHash = courseGraceContentHash({
      title: course.title,
      learningOutcomes,
      courseContent,
    })!;
    const result = { passed: true, scores: { G: 4 } };
    await prisma.graceAssessment.create({
      data: {
        contentHash,
        title: course.title,
        learningOutcomes,
        courseContent,
        status: "COMPLIANT",
        result,
        checkedAt: new Date(),
      },
    });
    await prisma.courseDescription.create({
      data: {
        submissionId: ids.submission,
        courseId: course.id,
        learningOutcomes,
        courseContent,
        labWork: "Practical work",
        entrepreneurialAspect: "Commercial application",
        gracePass: true,
        graceResult: result,
        graceStatus: "COMPLIANT",
        graceContentHash: contentHash,
        graceCheckedAt: new Date(),
      },
    });

    const response = await listCourses(
      new Request(
        `http://localhost/api/courses?submissionId=${ids.submission}`,
      ),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body[0].description).toMatchObject({
      entrepreneurialAspect: "Commercial application",
      gracePass: true,
      graceResult: { passed: true, scores: { G: 4 } },
      graceStatus: "COMPLIANT",
    });
  });

  it("derives transitions and the audit actor entirely on the server", async () => {
    authState.userId = ids.admin;
    await prisma.submission.update({
      where: { id: ids.submission },
      data: { status: "IN_REVIEW", currentPhase: 4 },
    });

    const response = await transitionSubmission(
      new NextRequest(
        `http://localhost/api/submissions/${ids.submission}/transition`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "REJECT",
            remarks: "Correct the learning outcomes",
            revisionItems: [{ section: "descriptions", field: "Learning outcomes", note: "Correct the learning outcomes." }],
            performedById: ids.hod,
            toPhase: 11,
          }),
        },
      ),
      { params: Promise.resolve({ id: ids.submission }) },
    );

    expect(response.status).toBe(200);
    // R4 (N2): Request revision goes to Departmental Revision, whatever the page sends.
    expect(
      await prisma.submission.findUniqueOrThrow({ where: { id: ids.submission }, select: { currentPhase: true, status: true } }),
    ).toEqual({ currentPhase: 4, status: "CORRECTIONS_REQUIRED" });
    expect(
      await prisma.phaseTransition.findFirst({
        where: { submissionId: ids.submission, action: "REJECT" },
        orderBy: { transitionedAt: "desc" },
        select: { performedById: true, toPhase: true },
      }),
    ).toEqual({ performedById: ids.admin, toPhase: 4 });

    await prisma.submission.update({
      where: { id: ids.submission },
      data: { status: "DRAFT", currentPhase: 1 },
    });
    await prisma.comment.deleteMany({ where: { submissionId: ids.submission, type: "REVISION" } });
  });

  it("hands work from Department to School to Academic Planning without duplicate approval", async () => {
    const cycleId = "seamless-handoff-cycle";
    const submissionId = "seamless-handoff-submission";
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "Seamless Handoff", createdById: ids.super },
    });
    await prisma.submission.create({
      data: {
        id: submissionId,
        title: "Seamless Handoff Submission",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId,
      },
    });
    await prepareDraftForSubmit(submissionId);

    const transition = (userId: string, action: string, remarks?: string) => {
      authState.userId = userId;
      return transitionSubmission(
        new NextRequest(
          `http://localhost/api/submissions/${submissionId}/transition`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, ...schoolBoardFor(action), remarks, ...overrideFor(userId) }),
          },
        ),
        { params: Promise.resolve({ id: submissionId }) },
      );
    };

    try {
      const departmentSubmit = await transition(ids.hod, "SUBMIT");
      expect(departmentSubmit.status).toBe(200);
      expect((await departmentSubmit.json()).submission).toMatchObject({
        currentPhase: 2,
        status: "IN_REVIEW",
      });

      // Academic Planning is not an extra approval layer before the School.
      expect((await transition(ids.admin, "APPROVE")).status).toBe(403);

      const schoolApproval = await transition(ids.dean, "APPROVE");
      expect(schoolApproval.status).toBe(200);
      expect((await schoolApproval.json()).submission).toMatchObject({
        currentPhase: 3,
        status: "IN_REVIEW",
      });

      // Once it reaches Academic Planning, the Dean's stage is complete.
      expect((await transition(ids.dean, "APPROVE")).status).toBe(403);

      // R4 (N1): vetting ends in Approve to Consolidation or Request
      // revision; it can't go back to the School, and approving needs the
      // vetting checklist complete.
      expect((await transition(ids.admin, "RETURN", "Please confirm the School-level details.")).status).toBe(403);
      expect(await (await transition(ids.admin, "APPROVE")).json()).toMatchObject({ code: "CHECKLIST_INCOMPLETE" });
      await vet(submissionId);

      // N2: Request revision goes to Departmental Revision, where the
      // department makes the changes and resubmits.
      const requested = await transition(ids.admin, "REJECT", "Please revise the mission.");
      expect(requested.status).toBe(200);
      expect(await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { currentPhase: true, status: true } })).toEqual({
        currentPhase: 4,
        status: "CORRECTIONS_REQUIRED",
      });
      authState.userId = ids.hod;
      expect(await canWriteSubmission((await getApiUser())!, submissionId)).toBe(true);
      authState.userId = ids.admin;
      expect(await canWriteSubmission((await getApiUser())!, submissionId)).toBe(false);
      expect((await transition(ids.dean, "SUBMIT")).status).toBe(403);
      // An open revision item keeps Submit closed (V13) until it is marked fixed.
      expect((await transition(ids.hod, "SUBMIT")).status).toBe(409);
      await prisma.comment.updateMany({ where: { submissionId, type: "REVISION" }, data: { status: "RESOLVED" } });
      const resubmitted = await transition(ids.hod, "SUBMIT");
      expect(resubmitted.status).toBe(200);
      expect((await resubmitted.json()).submission).toMatchObject({ currentPhase: 4, status: "IN_REVIEW" });

      // Verify to Consolidation, once every item is verified.
      expect(await (await transition(ids.admin, "APPROVE")).json()).toMatchObject({ code: "ITEMS_NOT_VERIFIED" });
      await verifyItems(submissionId);
      const verified = await transition(ids.admin, "APPROVE");
      expect(verified.status).toBe(200);
      expect((await verified.json()).submission).toMatchObject({ currentPhase: 5, status: "IN_REVIEW" });
      const report = await prisma.phaseTransition.findFirst({ where: { submissionId, fromPhase: 4, action: "APPROVE" }, select: { checkReport: true } });
      expect(report?.checkReport).toMatchObject({ checks: { mustFix: expect.any(Number) }, checklist: { policy: { status: "OK" } } });
    } finally {
      await prisma.activityLog.deleteMany({ where: { entityId: submissionId } });
      await prisma.submission.deleteMany({ where: { id: submissionId } });
      await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    }
  });

  it("blocks submission until every current course description is compliant", async () => {
    const cycleId = "grace-gate-cycle";
    const submissionId = "grace-gate-submission";
    const courseContent = Array.from(
      { length: 150 },
      (_, index) => `course${index + 1}`,
    ).join(" ");
    const learningOutcomes = ["Apply the course knowledge responsibly"];

    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "GRACE Gate Cycle", createdById: ids.super },
    });
    await prisma.submission.create({
      data: {
        id: submissionId,
        title: "GRACE Gate Submission",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId,
      },
    });
    const course = await prisma.course.create({
      data: {
        code: "GRC 101",
        title: "GRACE Gate Course",
        units: 2,
        semester: 1,
        level: 100,
        submissionId,
      },
    });
    const contentHash = courseGraceContentHash({
      title: course.title,
      learningOutcomes,
      courseContent,
    })!;
    await prisma.graceAssessment.create({
      data: {
        contentHash,
        title: course.title,
        courseContent,
        learningOutcomes,
      },
    });
    await prisma.courseDescription.create({
      data: {
        courseId: course.id,
        submissionId,
        courseContent,
        learningOutcomes,
        graceContentHash: contentHash,
      },
    });
    // Everything else is complete, so only the course's GRACE state decides.
    await prepareDraftForSubmit(submissionId, { course: false });

    authState.userId = ids.hod;
    const submit = () =>
      transitionSubmission(
        new NextRequest(
          `http://localhost/api/submissions/${submissionId}/transition`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "SUBMIT" }),
          },
        ),
        { params: Promise.resolve({ id: submissionId }) },
      );

    try {
      const pending = await submit();
      expect(pending.status).toBe(409);
      expect(await pending.json()).toMatchObject({
        code: "GRACE_COMPLIANCE_REQUIRED",
        blockers: { pending: ["GRC 101"] },
      });

      // Saving the bulletin can't be used to skip the workflow and GRACE.
      for (const status of ["IN_REVIEW", "APPROVED"]) {
        const bypass = await updateSubmission(
          new NextRequest(`http://localhost/api/submissions/${submissionId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status }),
          }),
          { params: Promise.resolve({ id: submissionId }) },
        );
        expect(bypass.status).toBe(400);
      }
      expect(
        await prisma.submission.findUniqueOrThrow({
          where: { id: submissionId },
          select: { status: true },
        }),
      ).toEqual({ status: "DRAFT" });

      const result = { passed: true, scores: { G: 3, R: 3, A: 3, C: 3, E: 3 } };
      await prisma.$transaction([
        prisma.graceAssessment.update({
          where: { contentHash },
          data: { status: "COMPLIANT", result, checkedAt: new Date() },
        }),
        prisma.courseDescription.update({
          where: { courseId: course.id },
          data: {
            graceStatus: "COMPLIANT",
            gracePass: true,
            graceResult: result,
            graceCheckedAt: new Date(),
          },
        }),
      ]);
      await prisma.courseDescription.update({
        where: { courseId: course.id },
        data: { courseContent: `${courseContent} changed` },
      });

      const changed = await submit();
      expect(changed.status).toBe(409);
      expect(await changed.json()).toMatchObject({
        blockers: { changed: ["GRC 101"] },
      });

      await prisma.courseDescription.update({
        where: { courseId: course.id },
        data: { courseContent },
      });
      expect((await submit()).status).toBe(200);
    } finally {
      await prisma.submission.deleteMany({ where: { id: submissionId } });
      await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    }
  });

  it("refuses approval past GRACE results that haven't passed, except a logged override", async () => {
    const cycleId = "grace-approval-cycle";
    const submissionId = "grace-approval-submission";
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "GRACE Approval Cycle", createdById: ids.super },
    });
    await prisma.submission.create({
      data: {
        id: submissionId,
        title: "GRACE Approval Submission",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId,
      },
    });
    await prepareDraftForSubmit(submissionId);

    const transition = (userId: string, action: string, extra: object = {}) => {
      authState.userId = userId;
      return transitionSubmission(
        new NextRequest(`http://localhost/api/submissions/${submissionId}/transition`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...schoolBoardFor(action), ...overrideFor(userId), ...extra }),
        }),
        { params: Promise.resolve({ id: submissionId }) },
      );
    };
    const phase = async () =>
      (
        await prisma.submission.findUniqueOrThrow({
          where: { id: submissionId },
          select: { currentPhase: true },
        })
      ).currentPhase;
    const reason = "Senate needs this bulletin before the GRACE rerun can finish.";

    try {
      expect((await transition(ids.hod, "SUBMIT")).status).toBe(200);
      expect(await phase()).toBe(2);

      // A result that fails after Submit (or a bulletin that reached review
      // before Submit checked) must not be approved on.
      await prisma.courseDescription.updateMany({
        where: { submissionId, course: { code: "RDY 101" } },
        data: { graceStatus: "NEEDS_REVISION", gracePass: false },
      });
      await prisma.submissionContent.update({
        where: { submissionId },
        data: { philosophyGracePass: false },
      });

      const blocked = await transition(ids.dean, "APPROVE");
      expect(blocked.status).toBe(409);
      const blockedBody = await blocked.json();
      expect(blockedBody).toMatchObject({
        code: "GRACE_APPROVAL_BLOCKED",
        blockers: { needsRevision: ["RDY 101"] },
      });
      expect(blockedBody.issues).toContain(PHILOSOPHY_GRACE_MESSAGE);
      expect(await phase()).toBe(2);

      // The page is told the same, and who may override.
      const submission = { id: submissionId, currentPhase: 2, status: "IN_REVIEW" as const };
      expect(
        (await getSubmissionWorkflow({ id: ids.dean, role: "DEAN" }, submission)).graceGate,
      ).toMatchObject({ blocked: true, canOverride: false });
      expect(
        (await getSubmissionWorkflow({ id: ids.super, role: "SUPER_ADMIN" }, submission))
          .graceGate,
      ).toMatchObject({ blocked: true, canOverride: true });

      // The Dean can't override, whatever the reason.
      const deanOverride = await transition(ids.dean, "APPROVE", { graceOverride: { reason } });
      expect(deanOverride.status).toBe(403);
      expect(await deanOverride.json()).toMatchObject({ code: "GRACE_OVERRIDE_NOT_ALLOWED" });

      // Super Admin needs to override deliberately, with a real reason.
      expect((await transition(ids.super, "APPROVE")).status).toBe(409);
      const shortReason = await transition(ids.super, "APPROVE", {
        graceOverride: { reason: "ok" },
      });
      expect(shortReason.status).toBe(400);
      expect(await shortReason.json()).toMatchObject({
        code: "GRACE_OVERRIDE_REASON_REQUIRED",
      });
      expect(await phase()).toBe(2);
      expect(
        await prisma.phaseTransition.count({ where: { submissionId, action: "APPROVE" } }),
      ).toBe(0);

      const overridden = await transition(ids.super, "APPROVE", {
        graceOverride: { reason: `  ${reason}  ` },
      });
      expect(overridden.status).toBe(200);
      expect(await phase()).toBe(3);
      const ledger = await prisma.phaseTransition.findFirstOrThrow({
        where: { submissionId, action: "APPROVE" },
      });
      expect(ledger).toMatchObject({
        fromPhase: 2,
        toPhase: 3,
        actorRole: "SUPER_ADMIN",
        performedById: ids.super,
        graceOverride: {
          reason,
          courses: { needsRevision: ["RDY 101"] },
          philosophy: true,
        },
      });
      const activity = await prisma.activityLog.findFirstOrThrow({
        where: { entityId: submissionId, action: "SUBMISSION_APPROVE" },
      });
      expect(activity.description).toContain("override");
      expect(activity.description).toContain(reason);

      // An override covers one approval only: the next phase is gated again.
      const nextPhase = await transition(ids.admin, "APPROVE");
      expect(nextPhase.status).toBe(409);
      expect(await phase()).toBe(3);

      // Once the results pass, approval needs no override and records none.
      await prisma.courseDescription.updateMany({
        where: { submissionId },
        data: { graceStatus: "COMPLIANT", gracePass: true },
      });
      await prisma.submissionContent.update({
        where: { submissionId },
        data: { philosophyGracePass: true },
      });
      await vet(submissionId);
      const clean = await transition(ids.admin, "APPROVE");
      expect(clean.status).toBe(200);
      const cleanLedger = await prisma.phaseTransition.findFirstOrThrow({
        where: { submissionId, action: "APPROVE", fromPhase: 3 },
      });
      expect(cleanLedger.graceOverride).toBeNull();
    } finally {
      await prisma.activityLog.deleteMany({ where: { entityId: submissionId } });
      await prisma.submission.deleteMany({ where: { id: submissionId } });
      await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    }
  });

  it("blocks transition attempts outside the user's academic unit", async () => {
    const outsideSubmission = await prisma.submission.create({
      data: {
        title: "Outside Department Submission",
        programmeId: ids.programmeB,
        createdById: ids.super,
        cycleId: ids.cycle,
        status: "IN_REVIEW",
      },
    });
    authState.userId = ids.hod;

    const response = await transitionSubmission(
      new NextRequest(
        `http://localhost/api/submissions/${outsideSubmission.id}/transition`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "RETURN",
            remarks: "Attempted out-of-scope change",
          }),
        },
      ),
      { params: Promise.resolve({ id: outsideSubmission.id }) },
    );

    expect(response.status).toBe(403);
  });

  it("uses the signed-in user as comment author", async () => {
    authState.userId = ids.hod;
    const response = await createComment(
      new NextRequest(
        `http://localhost/api/submissions/${ids.submission}/comments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: "Please clarify this section",
            type: "QUESTION",
            authorId: ids.admin,
          }),
        },
      ),
      { params: Promise.resolve({ id: ids.submission }) },
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ authorId: ids.hod });
  });

  it("rejects mismatched programme and submission export scopes", async () => {
    authState.userId = ids.hod;
    const hod = (await getApiUser())!;

    expect(
      await canExportBulletin(hod, {
        level: "department",
        submissionId: ids.submission,
        programmeId: ids.programmeA,
      }),
    ).toBe(true);
    expect(
      await canExportBulletin(hod, {
        level: "department",
        submissionId: ids.submission,
        programmeId: ids.programmeB,
      }),
    ).toBe(false);
  });

  it("lists university-wide courses in the registry import source", async () => {
    authState.userId = ids.hod;
    await prisma.masterCourse.create({
      data: {
        code: "GST 101",
        title: "University-wide Course",
        units: 2,
        type: "GENERAL",
        ownership: "INSTITUTIONAL",
        level: 100,
        semester: 1,
        discoverable: true,
      },
    });

    const response = await listMasterCourses(
      new Request("http://localhost/api/master-courses?discoverable=true"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "GST 101",
          ownership: "INSTITUTIONAL",
        }),
      ]),
    );
  });

  it("pages and searches the Registry on the server", async () => {
    authState.userId = ids.admin;
    await prisma.masterCourse.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({
        code: `PGN ${String(101 + i)}`,
        title: `Paging Course ${i + 1}`,
        units: 2,
        type: "CORE" as const,
        ownership: "INSTITUTIONAL" as const,
        level: 100,
        semester: 1,
        discoverable: true,
      })),
    });

    const firstPage = await listMasterCourses(
      new Request("http://localhost/api/master-courses?page=1&q=paging%20course"),
    );
    expect(firstPage.status).toBe(200);
    const first = await firstPage.json();
    expect(first).toMatchObject({ total: 30, page: 1, pageSize: 25, pageCount: 2 });
    expect(first.items).toHaveLength(25);

    const secondPage = await listMasterCourses(
      new Request("http://localhost/api/master-courses?page=2&q=PGN"),
    );
    const second = await secondPage.json();
    expect(second.items).toHaveLength(5);
    const firstCodes = new Set(first.items.map((c: { code: string }) => c.code));
    expect(second.items.some((c: { code: string }) => firstCodes.has(c.code))).toBe(false);

    const summary = await listMasterCourses(
      new Request("http://localhost/api/master-courses?fields=summary&q=PGN"),
    );
    const summaryRows = await summary.json();
    expect(summaryRows).toHaveLength(30);
    expect(Object.keys(summaryRows[0]).sort()).toEqual(
      ["code", "id", "level", "semester", "title", "type", "units"],
    );

    await prisma.masterCourse.deleteMany({ where: { code: { startsWith: "PGN " } } });
  });

  it("preloads the central GST pool into an HoD submission, locked (W1)", async () => {
    authState.userId = ids.hod;
    await prisma.submission.update({
      where: { id: ids.submission },
      data: { status: "DRAFT", currentPhase: 1 },
    });
    const masterCourse = await prisma.masterCourse.create({
      data: {
        code: "GST 111",
        title: "Communication in English",
        units: 2,
        type: "GST_NUC",
        ownership: "INSTITUTIONAL",
        level: 100,
        semester: 1,
        description: "Shared course content from the central GST pool.",
        learningOutcomes: ["Communicate effectively in an academic setting"],
        courseContent: "Shared course content from the central GST pool.",
        ownerDeptId: ids.departmentA,
        discoverable: true,
      },
    });

    // The Registry routes preload drafts when a course is added (G6: reading
    // the list no longer does).
    await preloadRegistryCoursesForSubmission(ids.submission);
    const response = await listCourses(
      new Request(
        `http://localhost/api/courses?submissionId=${ids.submission}`,
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "GST 111",
          isGeneralEducation: true,
          isMandatory: true,
          masterCourse: expect.objectContaining({
            ownership: "INSTITUTIONAL",
          }),
          description: expect.objectContaining({
            courseContent: "Shared course content from the central GST pool.",
          }),
        }),
      ]),
    );
    expect(
      await prisma.programmeCourse.findUnique({
        where: {
          programmeId_courseId: {
            programmeId: ids.programmeA,
            courseId: (
              await prisma.masterCourse.findUniqueOrThrow({
                where: { code: "GST 111" },
              })
            ).id,
          },
        },
      }),
    ).not.toBeNull();

    const updated = await updateMasterCourse(
      new Request(`http://localhost/api/master-courses/${masterCourse.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learningOutcomes: ["Write and present clearly for different audiences"],
          courseContent: "Updated centrally by the hosting department.",
        }),
      }),
      { params: Promise.resolve({ id: masterCourse.id }) },
    );
    expect(updated.status).toBe(200);
    expect(
      await prisma.course.findUnique({
        where: {
          code_submissionId: {
            code: "GST 111",
            submissionId: ids.submission,
          },
        },
        include: { description: true },
      }),
    ).toMatchObject({
      description: {
        learningOutcomes: ["Write and present clearly for different audiences"],
        courseContent: "Updated centrally by the hosting department.",
        gracePass: false,
      },
    });
  });

  it("hides another department's discoverable courses from an HOD", async () => {
    authState.userId = ids.admin;
    await prisma.masterCourse.create({
      data: {
        code: "OUT 201",
        title: "Outside Department Course",
        units: 2,
        type: "CORE",
        ownership: "DEPARTMENT",
        ownerDeptId: ids.departmentB,
        level: 200,
        semester: 1,
        discoverable: true,
      },
    });

    authState.userId = ids.hod;
    const response = await listMasterCourses(
      new Request("http://localhost/api/master-courses?discoverable=true"),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).map((course: { code: string }) => course.code)).not.toContain(
      "OUT 201",
    );
  });

  it("bulk imports staff only into the HOD's department", async () => {
    authState.userId = ids.hod;
    const row = {
      type: "ACADEMIC",
      title: "DR",
      gender: "FEMALE",
      surname: "Bulk",
      firstName: "Staff",
      middleName: "",
      highestQualification: "PHD",
      academicRank: "LECTURER_I",
      customJobTitle: "",
      specialization: "Testing",
      email: "bulk.staff@example.edu",
    };
    const allowed = await bulkImportStaff(
      new Request("http://localhost/api/staff/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ departmentId: ids.departmentA, rows: [row] }),
      }),
    );
    expect(allowed.status).toBe(201);
    expect(
      await prisma.staff.count({
        where: { departmentId: ids.departmentA, email: row.email },
      }),
    ).toBe(1);

    const denied = await bulkImportStaff(
      new Request("http://localhost/api/staff/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          departmentId: ids.departmentB,
          rows: [{ ...row, email: "outside.staff@example.edu" }],
        }),
      }),
    );
    expect(denied.status).toBe(403);
  });

  it("validates staff email and non-academic job titles on create and update", async () => {
    authState.userId = ids.hod;
    const base = {
      type: "NON_ACADEMIC",
      title: "MS",
      gender: "FEMALE",
      surname: "Directory",
      firstName: "Tester",
      middleName: "",
      highestQualification: "MASTERS",
      academicRank: "OTHER",
      specialization: "Administration",
      departmentId: ids.departmentA,
    };

    const missingJobTitle = await createStaff(
      new Request("http://localhost/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...base, email: "directory@example.edu" }),
      }),
    );
    expect(missingJobTitle.status).toBe(400);

    const invalidEmail = await createStaff(
      new Request("http://localhost/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...base,
          customJobTitle: "Programme Officer",
          email: "not-an-email",
        }),
      }),
    );
    expect(invalidEmail.status).toBe(400);

    const created = await createStaff(
      new Request("http://localhost/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...base,
          customJobTitle: "Programme Officer",
          email: "directory.tester@example.edu",
        }),
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { id: string };

    const invalidUpdate = await updateStaff(
      new Request(`http://localhost/api/staff/${createdBody.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "still-not-an-email" }),
      }),
      { params: Promise.resolve({ id: createdBody.id }) },
    );
    expect(invalidUpdate.status).toBe(400);

    // The Staff Directory saves each row whole: a row saved without an email
    // comes back with email: null and must save again (DAP simulation, December 3).
    const withoutEmail = await updateStaff(
      new Request(`http://localhost/api/staff/${createdBody.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "" }),
      }),
      { params: Promise.resolve({ id: createdBody.id }) },
    );
    expect(withoutEmail.status).toBe(200);
    const savedRow = (await withoutEmail.json()) as Record<string, unknown>;
    expect(savedRow.email).toBeNull();
    const savedAgain = await updateStaff(
      new Request(`http://localhost/api/staff/${createdBody.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(savedRow),
      }),
      { params: Promise.resolve({ id: createdBody.id }) },
    );
    expect(savedAgain.status).toBe(200);
    const withEmail = await updateStaff(
      new Request(`http://localhost/api/staff/${createdBody.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "  directory.tester@example.edu " }),
      }),
      { params: Promise.resolve({ id: createdBody.id }) },
    );
    expect(((await withEmail.json()) as { email: string }).email).toBe("directory.tester@example.edu");
  });

  it("bulk imports courses with their complete learning details", async () => {
    authState.userId = ids.hod;
    const response = await bulkImportCourses(
      new Request("http://localhost/api/courses/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: ids.submission,
          rows: [
            {
              code: "BLK 201",
              title: "Bulk Import Course",
              units: 3,
              status: "CORE",
              semester: 1,
              level: 200,
              prerequisites: "",
              learningOutcomes: ["Validate imported course data"],
              courseContent: "Detailed imported content",
              labWork: "Import exercises",
              entrepreneurialAspect: "Prepare a reusable template",
            },
          ],
        }),
      }),
    );
    expect(response.status).toBe(201);
    const importedCourse = await prisma.course.findUniqueOrThrow({
      where: {
        code_submissionId: { code: "BLK 201", submissionId: ids.submission },
      },
      include: { description: true },
    });
    expect(importedCourse).toMatchObject({
      description: {
        learningOutcomes: ["Validate imported course data"],
        courseContent: "Detailed imported content",
        labWork: "Import exercises",
        entrepreneurialAspect: "Prepare a reusable template",
        graceStatus: "PENDING",
        gracePass: false,
      },
    });
    expect(
      await prisma.graceAssessment.count({
        where: { courseDescriptions: { some: { courseId: importedCourse.id } } },
      }),
    ).toBeGreaterThan(0);
  });

  it("allows only administrators to bulk upload Registry courses", async () => {
    const payload = {
      rows: [
        {
          code: "GST 202",
          title: "University Enterprise Studies",
          units: 2,
          type: "GST_BU",
          ownership: "INSTITUTIONAL",
          level: 200,
          semester: 2,
          description: "University-wide GST course",
          ownerDepartmentCode: "",
          ownerSchoolCode: "",
          discoverable: true,
        },
      ],
    };

    authState.userId = ids.hod;
    expect(
      (
        await bulkImportMasterCourses(
          new Request("http://localhost/api/master-courses/bulk", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }),
        )
      ).status,
    ).toBe(403);

    authState.userId = ids.super;
    const response = await bulkImportMasterCourses(
      new Request("http://localhost/api/master-courses/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
    expect(response.status).toBe(201);
    expect(
      await prisma.masterCourse.findUnique({ where: { code: "GST 202" } }),
    ).toMatchObject({ ownership: "INSTITUTIONAL", type: "GST_BU" });
  });

  it("matches an official source programme name and preloads its Registry course", async () => {
    authState.userId = ids.super;
    const response = await bulkImportMasterCourses(
      new Request("http://localhost/api/master-courses/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: [
            {
              code: "CCM 301",
              title: "CCMAS Programme Course",
              units: 3,
              type: "CORE",
              ownership: "INSTITUTIONAL",
              level: 300,
              semester: 1,
              learningOutcomes: ["Apply the programme curriculum"],
              courseContent: "Official programme course content.",
              curriculumSource: "CCMAS 2023",
              sourceReference: "Official test source",
              sourceProgrammes: ["Test Programme A"],
              discoverable: true,
            },
          ],
        }),
      }),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ linked: 1 });

    const master = await prisma.masterCourse.findUniqueOrThrow({
      where: { code: "CCM 301" },
    });
    expect(
      await prisma.programmeCourse.findUnique({
        where: {
          programmeId_courseId: {
            programmeId: ids.programmeA,
            courseId: master.id,
          },
        },
      }),
    ).not.toBeNull();
    expect(
      await prisma.course.findUnique({
        where: {
          code_submissionId: {
            code: "CCM 301",
            submissionId: ids.submission,
          },
        },
        include: { description: true },
      }),
    ).toMatchObject({
      description: {
        learningOutcomes: ["Apply the programme curriculum"],
        courseContent: "Official programme course content.",
      },
    });
  });

  it("never marks a failed GRACE service call as compliant", async () => {
    authState.userId = ids.hod;
    const course = await prisma.course.create({
      data: {
        code: "TST 102",
        title: "Unsaved Description Course",
        units: 2,
        semester: 1,
        level: 100,
        submissionId: ids.submission,
      },
    });
    const previousKey = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "";
    const content = Array.from({ length: 150 }, () => "word").join(" ");
    const contentHash = courseGraceContentHash({
      title: course.title,
      learningOutcomes: [],
      courseContent: content,
    })!;
    await prisma.graceAssessment.create({
      data: {
        contentHash,
        title: course.title,
        learningOutcomes: [],
        courseContent: content,
      },
    });
    await prisma.courseDescription.create({
      data: {
        courseId: course.id,
        submissionId: ids.submission,
        learningOutcomes: [],
        courseContent: content,
        graceContentHash: contentHash,
      },
    });

    let response!: Response;
    try {
      response = await checkGrace(
        new NextRequest("http://localhost/api/grace-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "course",
            courseId: course.id,
          }),
        }),
      );
    } finally {
      if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = previousKey;
    }

    expect(response.status).toBe(503);
    expect(
      await prisma.courseDescription.findUnique({
        where: { courseId: course.id },
        select: { submissionId: true, gracePass: true, graceStatus: true },
      }),
    ).toMatchObject({
      submissionId: ids.submission,
      gracePass: false,
      graceStatus: "ERROR",
    });
  });
});

describe("daily summary emails", () => {
  it("sends one summary per person and never repeats activity", async () => {
    // Earlier tests leave transitions behind; treat them as already summarised.
    const earlier = await prisma.phaseTransition.findMany({
      where: { notification: null },
      select: { id: true },
    });
    await prisma.phaseTransitionNotification.createMany({
      data: earlier.map((t) => ({ transitionId: t.id })),
    });

    const submitted = new Date(Date.now() - 60 * 60 * 1000);
    await prisma.phaseTransition.createMany({
      data: [
        {
          submissionId: ids.submission,
          fromPhase: 1,
          toPhase: 2,
          action: "SUBMIT",
          performedById: ids.hod,
          transitionedAt: submitted,
        },
        {
          submissionId: ids.submission,
          fromPhase: 2,
          toPhase: 1,
          action: "RETURN",
          remarks: "Please expand the programme philosophy.",
          performedById: ids.dean,
          transitionedAt: new Date(submitted.getTime() + 60_000),
        },
        {
          submissionId: ids.submission,
          fromPhase: 2,
          toPhase: 3,
          action: "APPROVE",
          performedById: ids.dean,
          transitionedAt: new Date(submitted.getTime() + 120_000),
        },
        {
          // Emailed by older code, which marked the row itself, after the
          // migration had carried the earlier marks across.
          id: "digest-legacy-sent",
          submissionId: ids.submission,
          fromPhase: 1,
          toPhase: 2,
          action: "SUBMIT",
          performedById: ids.hod,
          transitionedAt: new Date(submitted.getTime() - 60_000),
          notifiedAt: submitted,
        },
      ],
    });

    const sent: Array<{ to: string[]; subject: string; text: string }> = [];
    const previousKey = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "test-key";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 200 });
      });

    try {
      const first = await sendDailyDigests();
      expect(first).toMatchObject({ transitions: 3, failed: 0 });

      // The Department hand-off goes to the active Dean for that School.
      const deanEmails = sent.filter((m) => m.subject.includes("School Board review"));
      expect(deanEmails.map((m) => m.to[0]).sort()).toEqual(
        [
          `${ids.dean}@babcock.edu.ng`,
          "invited.user@example.edu",
        ].sort(),
      );

      // The Dean's approval goes to every active Academic Planning admin.
      const adminEmails = sent.filter((m) =>
        m.subject.includes("Academic Planning"),
      );
      expect(adminEmails.map((m) => m.to[0]).sort()).toEqual(
        [`${ids.admin}@babcock.edu.ng`, `${ids.super}@babcock.edu.ng`].sort(),
      );

      // The department's HOD and every assigned programme coordinator get the
      // decision with the remarks; the deactivated HOD gets nothing.
      const hodEmails = sent.filter((m) => m.subject.includes("your bulletin"));
      expect(hodEmails.map((m) => m.to[0]).sort()).toEqual(
        [
          `${ids.hod}@babcock.edu.ng`,
          `${ids.coordinator}@babcock.edu.ng`,
          "second.coordinator@example.edu",
        ].sort(),
      );
      expect(hodEmails[0].subject).toContain("changes requested");
      expect(hodEmails[0].text).toContain("Please expand the programme philosophy.");

      // A second run finds nothing new and sends nothing.
      sent.length = 0;
      const second = await sendDailyDigests();
      expect(second.transitions).toBe(0);
      expect(sent).toHaveLength(0);

      // What was sent is recorded beside the ledger; its rows are untouched,
      // and the row older code marked is neither re-sent nor re-recorded.
      expect(
        await prisma.phaseTransition.findMany({
          where: { notifiedAt: { not: null } },
          select: { id: true },
        }),
      ).toEqual([{ id: "digest-legacy-sent" }]);
      expect(
        await prisma.phaseTransitionNotification.count({
          where: { transitionId: "digest-legacy-sent" },
        }),
      ).toBe(0);
    } finally {
      fetchSpy.mockRestore();
      if (previousKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = previousKey;
    }
  });
});

describe("emails sent the moment a programme moves", () => {
  it("tells the Head at once, once, and leaves a failed one to the daily summary", async () => {
    const move = (id: string, data: object) =>
      prisma.phaseTransition.create({
        data: { id, submissionId: ids.submission, fromPhase: 2, toPhase: 1, action: "RETURN", performedById: ids.dean, ...data },
      });
    await move("now-return", { remarks: "Rewrite the mission.", dueAt: new Date("2027-03-09T00:00:00Z") });
    await move("now-other", { fromPhase: 1, toPhase: 2, action: "SUBMIT", performedById: ids.hod });

    const sent: Array<{ to: string[]; subject: string; text: string }> = [];
    let status = 200;
    const previousKey = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "test-key";
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status });
    });
    try {
      expect(await sendMoveEmailsNow(["now-return"])).toMatchObject({ transitions: 1, failed: 0 });
      const toHead = sent.find((m) => m.to[0] === `${ids.hod}@babcock.edu.ng`)!;
      expect(toHead.subject).toMatch(/: changes needed by .*9.*2027/);
      expect(toHead.text).toContain("Rewrite the mission.");
      expect(toHead.text).toContain(`/submissions/${ids.submission}`);
      expect(sent.some((m) => m.subject.includes("Daily summary"))).toBe(false);
      sent.length = 0;
      expect(await sendMoveEmailsNow(["now-return"])).toMatchObject({ transitions: 0 });
      expect(sent).toHaveLength(0);

      status = 500;
      expect((await sendMoveEmailsNow(["now-other"]))!.failed).toBeGreaterThan(0);
      status = 200;
      sent.length = 0;
      expect((await sendDailyDigests()).transitions).toBe(1);
      expect(sent.every((m) => m.subject.startsWith("Daily summary"))).toBe(true);
    } finally {
      quiet.mockRestore();
      fetchSpy.mockRestore();
      if (previousKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = previousKey;
    }
  });
});

describe("CCMAS catalogue sync", () => {
  it("never overwrites university courses and changes nothing on a repeat run", async () => {
    const { version } = getCcmasCatalogueSummary();
    // Take a real CCMAS code and pretend the university already created it.
    const catalogueCode = (await import("@/data/ccmas/catalogue.json")).default
      .courses[0].code as string;
    await prisma.masterCourse.create({
      data: {
        code: catalogueCode,
        title: "Babcock's own version",
        units: 2,
        type: "CORE",
        ownership: "DEPARTMENT",
        ownerDeptId: ids.departmentA,
        level: 100,
        semester: 1,
      },
    });

    try {
      const started = Date.now();
      const first = await syncCcmasCatalogue(ids.super);
      const firstMs = Date.now() - started;

      expect(first.skippedUniversityCodes).toContain(catalogueCode);
      expect(first.created).toBe(first.catalogueCourses - first.skippedUniversityCodes.length);
      const kept = await prisma.masterCourse.findUnique({
        where: { code: catalogueCode },
        select: { title: true, ownership: true, curriculumSource: true },
      });
      expect(kept).toEqual({
        title: "Babcock's own version",
        ownership: "DEPARTMENT",
        curriculumSource: null,
      });

      // The batched sync should comfortably fit a serverless time limit.
      expect(firstMs).toBeLessThan(120_000);

      // Nothing changed, so a second run writes nothing.
      const second = await syncCcmasCatalogue(ids.super);
      expect(second).toMatchObject({ created: 0, updated: 0, linksCreated: 0, linksUpdated: 0 });

      // In-progress submissions are not modified by the sync.
      expect(
        await prisma.course.count({ where: { submissionId: ids.submission, code: catalogueCode } }),
      ).toBe(0);

      const logged = await prisma.activityLog.count({
        where: { action: "CCMAS_CATALOGUE_SYNCHRONISED" },
      });
      expect(logged).toBe(2);
    } finally {
      await prisma.programmeCourse.deleteMany({
        where: { course: { curriculumSource: version } },
      });
      await prisma.masterCourse.deleteMany({ where: { curriculumSource: version } });
      await prisma.masterCourse.deleteMany({ where: { code: catalogueCode } });
    }
  }, 180_000);
});

describe("activity log", () => {
  it("records one entry per autosave session but keeps different records apart", async () => {
    const base = {
      actorId: ids.hod,
      action: "COURSE_UPDATED",
      entityType: "SUBMISSION",
      entityId: ids.submission,
      coalesceWithinMinutes: 30,
    };
    await recordActivity({ ...base, description: "Updated TST 901 - Coalesce Test." });
    await recordActivity({ ...base, description: "Updated TST 901 - Coalesce Test." });
    await recordActivity({ ...base, description: "Updated TST 901 - Coalesce Test." });
    await recordActivity({ ...base, description: "Updated TST 902 - Another Course." });

    const entries = await prisma.activityLog.findMany({
      where: { actorId: ids.hod, description: { startsWith: "Updated TST 90" } },
      select: { description: true },
    });
    expect(entries.map((e) => e.description).sort()).toEqual([
      "Updated TST 901 - Coalesce Test.",
      "Updated TST 902 - Another Course.",
    ]);

    // Without a window every call is recorded.
    await recordActivity({ ...base, coalesceWithinMinutes: undefined, description: "Updated TST 901 - Coalesce Test." });
    expect(
      await prisma.activityLog.count({
        where: { actorId: ids.hod, description: "Updated TST 901 - Coalesce Test." },
      }),
    ).toBe(2);
  });
});

describe("registry preload", () => {
  it("keeps Registry courses that share a title instead of failing", async () => {
    const shared = {
      title: "Nigerian Peoples and Culture",
      units: 2,
      type: "GST_NUC" as const,
      ownership: "INSTITUTIONAL" as const,
      level: 100,
      semester: 1,
      discoverable: true,
    };
    await prisma.masterCourse.createMany({
      data: [
        { ...shared, code: "DUP 112" },
        { ...shared, code: "DUP 113" },
      ],
    });
    // Linked to the programme, so the preload brings them in (only the
    // section 6.1 block comes in without a link).
    const duplicates = await prisma.masterCourse.findMany({ where: { code: { in: ["DUP 112", "DUP 113"] } } });
    await prisma.programmeCourse.createMany({
      data: duplicates.map((course) => ({ programmeId: ids.programmeA, courseId: course.id })),
    });
    // Earlier tests may have moved the shared fixture along the workflow.
    await prisma.submission.update({
      where: { id: ids.submission },
      data: { status: "DRAFT", currentPhase: 1 },
    });
    try {
      await expect(
        preloadRegistryCoursesForSubmission(ids.submission),
      ).resolves.toMatchObject({ added: expect.any(Number) });
      const courses = await prisma.course.findMany({
        where: { submissionId: ids.submission, code: { in: ["DUP 112", "DUP 113"] } },
        select: { code: true, title: true },
        orderBy: { code: "asc" },
      });
      // GST 112 in the General Education block already has the plain title.
      expect(courses).toEqual([
        { code: "DUP 112", title: "Nigerian Peoples and Culture (DUP 112)" },
        { code: "DUP 113", title: "Nigerian Peoples and Culture (DUP 113)" },
      ]);

      // Running it again links the existing rows without errors.
      await expect(
        preloadRegistryCoursesForSubmission(ids.submission),
      ).resolves.toMatchObject({ added: 0 });
    } finally {
      await prisma.course.deleteMany({
        where: { submissionId: ids.submission, code: { in: ["DUP 112", "DUP 113"] } },
      });
      await prisma.programmeCourse.deleteMany({
        where: { course: { code: { in: ["DUP 112", "DUP 113"] } } },
      });
      await prisma.masterCourse.deleteMany({
        where: { code: { in: ["DUP 112", "DUP 113"] } },
      });
    }
  });
});

describe("dashboard action required", () => {
  it("lists only Phase 2 bulletins for a Dean, including returned ones", async () => {
    const cycleIds = ["test-cycle-act-1", "test-cycle-act-2", "test-cycle-act-3"];
    await prisma.reviewCycle.createMany({
      data: cycleIds.map((id) => ({ id, name: id, createdById: ids.super })),
    });
    const rows = [
      { cycleId: cycleIds[0], currentPhase: 2, status: "IN_REVIEW" as const },
      { cycleId: cycleIds[1], currentPhase: 2, status: "CORRECTIONS_REQUIRED" as const },
      { cycleId: cycleIds[2], currentPhase: 3, status: "IN_REVIEW" as const },
    ];
    await prisma.submission.createMany({
      data: rows.map((row, i) => ({
        id: `test-action-${i}`,
        title: `Action ${i}`,
        programmeId: ids.programmeA,
        createdById: ids.hod,
        ...row,
      })),
    });
    try {
      authState.userId = ids.dean;
      const deanStats = await (
        await getDashboardStats(new Request("http://localhost/api/dashboard/stats"))
      ).json();
      expect(
        deanStats.actionRequired.items
          .map((item: { id: string }) => item.id)
          .filter((id: string) => id.startsWith("test-action-"))
          .sort(),
      ).toEqual(["test-action-0", "test-action-1"]);

      // Phase 2 corrections belong to the Dean, not the department.
      authState.userId = ids.hod;
      const hodStats = await (
        await getDashboardStats(new Request("http://localhost/api/dashboard/stats"))
      ).json();
      expect(
        hodStats.actionRequired.items.map((item: { id: string }) => item.id),
      ).not.toContain("test-action-1");
    } finally {
      await prisma.submission.deleteMany({ where: { id: { startsWith: "test-action-" } } });
      await prisma.reviewCycle.deleteMany({ where: { id: { in: cycleIds } } });
    }
  });
});

describe("HOD browsing within their school", () => {
  const sibling = {
    department: "test-department-a2",
    programme: "test-programme-a2",
    submission: "test-submission-a2",
    outside: "test-submission-b",
    cycle: "test-cycle-browse",
  };

  beforeAll(async () => {
    // Own cycle, so these don't clash with submissions left by earlier tests.
    await prisma.reviewCycle.create({
      data: { id: sibling.cycle, name: sibling.cycle, createdById: ids.super },
    });
    await prisma.submission.create({
      data: { id: "test-submission-a-browse", title: "Own", programmeId: ids.programmeA, createdById: ids.hod, cycleId: sibling.cycle, status: "DRAFT" },
    });
    await prisma.department.create({
      data: { id: sibling.department, name: "Test Department A2", code: "TDA2", schoolId: ids.schoolA },
    });
    await prisma.programme.create({
      data: { id: sibling.programme, name: "Test Programme A2", code: "TPA2", departmentId: sibling.department },
    });
    await prisma.submission.createMany({
      data: [
        { id: sibling.submission, title: "Sibling", programmeId: sibling.programme, createdById: ids.super, cycleId: sibling.cycle, status: "DRAFT" },
        { id: sibling.outside, title: "Other school", programmeId: ids.programmeB, createdById: ids.super, cycleId: sibling.cycle, status: "DRAFT" },
      ],
    });
    await prisma.comment.create({
      data: { submissionId: sibling.submission, authorId: ids.dean, content: "Internal note", type: "ISSUE", phase: 1 },
    });
  });

  afterAll(async () => {
    await prisma.comment.deleteMany({ where: { submissionId: sibling.submission } });
    await prisma.submission.deleteMany({ where: { cycleId: sibling.cycle } });
    await prisma.reviewCycle.deleteMany({ where: { id: sibling.cycle } });
    await prisma.programme.deleteMany({ where: { id: sibling.programme } });
    await prisma.department.deleteMany({ where: { id: sibling.department } });
  });

  it("can read but not edit or comment on another department's bulletin in the school", async () => {
    authState.userId = ids.hod;
    const hod = (await getApiUser())!;
    expect(await canReadSubmission(hod, sibling.submission)).toBe(true);
    expect(await canViewSubmission(hod, sibling.submission)).toBe(false);
    expect(await canWriteSubmission(hod, sibling.submission)).toBe(false);
    expect(await canReadSubmission(hod, sibling.outside)).toBe(false);

    const response = await getSubmission(
      new NextRequest(`http://localhost/api/submissions/${sibling.submission}`),
      { params: Promise.resolve({ id: sibling.submission }) },
    );
    expect(response.status).toBe(200);
    const browsed = await response.json();
    expect(browsed.comments).toEqual([]);
    // A draft at Phase 1 belongs to HODs by role, but not this one: the page
    // gets no actions and no editing, and Submit is refused if called directly.
    expect(browsed.workflow).toEqual({
      actions: [],
      canEdit: false,
      clearedPreviousGate: false,
      requiredEvidence: null,
      graceGate: null,
      submitClosed: null,
      override: null,
    });
    const submit = await transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${sibling.submission}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SUBMIT" }),
      }),
      { params: Promise.resolve({ id: sibling.submission }) },
    );
    expect(submit.status).toBe(403);

    const comment = await createComment(
      new NextRequest(`http://localhost/api/submissions/${sibling.submission}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "Not mine", type: "QUESTION" }),
      }),
      { params: Promise.resolve({ id: sibling.submission }) },
    );
    expect(comment.status).toBe(403);
  });

  it("lists the school only when asked, and never another school", async () => {
    authState.userId = ids.hod;
    const listIds = async (query: string) =>
      ((await (await listSubmissions(new NextRequest(`http://localhost/api/submissions?cycleId=${sibling.cycle}${query}`))).json()) as { id: string }[]).map((row) => row.id);

    const own = await listIds("");
    expect(own).toContain("test-submission-a-browse");
    expect(own).not.toContain(sibling.submission);

    const school = await listIds("&scope=school");
    expect(school).toEqual(expect.arrayContaining(["test-submission-a-browse", sibling.submission]));
    expect(school).not.toContain(sibling.outside);

    // A schoolId in the URL no longer widens an HOD's list.
    const spoofed = await listIds(`&schoolId=${ids.schoolB}`);
    expect(spoofed).not.toContain(sibling.outside);
    expect(spoofed).toContain("test-submission-a-browse");
  });
});

// The server refuses what the page hides: the wrong school, the wrong role,
// and the wrong phase each get a 403, and a refusal changes nothing.
describe("server-side refusals", () => {
  const request = (path: string, method = "GET", body?: object) =>
    new NextRequest(`http://localhost${path}`, {
      method,
      ...(body && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });
  const transition = (id: string, action: string, remarks?: string) =>
    transitionSubmission(
      request(`/api/submissions/${id}/transition`, "POST", { action, ...schoolBoardFor(action), remarks }),
      routeParams(id),
    );
  // Each test gets its own cycle: a programme has one submission per cycle.
  const createSubmission = async (key: string, programmeId: string, title: string) => {
    const cycle = await prisma.reviewCycle.create({
      data: { id: `refusal-${key}`, name: `Refusal ${key}`, createdById: ids.super },
    });
    return prisma.submission.create({
      data: { title, programmeId, createdById: ids.super, cycleId: cycle.id },
    });
  };
  const removeSubmission = async (submission: { id: string; cycleId: string | null }) => {
    await prisma.submission.delete({ where: { id: submission.id } });
    if (submission.cycleId) {
      await prisma.reviewCycle.delete({ where: { id: submission.cycleId } });
    }
  };

  it("refuses another school's submission on read and returns no record", async () => {
    const outside = await createSubmission("read", ids.programmeB, "Other School Bulletin");

    try {
      for (const userId of [ids.hod, ids.coordinator, ids.dean]) {
        authState.userId = userId;
        const record = await getSubmission(
          request(`/api/submissions/${outside.id}`),
          routeParams(outside.id),
        );
        expect(record.status).toBe(403);
        expect(await record.json()).toEqual({ error: NO_ACCESS });

        const comments = await listComments(
          request(`/api/submissions/${outside.id}/comments`),
          routeParams(outside.id),
        );
        expect(comments.status).toBe(403);

        const courses = await listCourses(
          new Request(`http://localhost/api/courses?submissionId=${outside.id}`),
        );
        expect(courses.status).toBe(403);
      }

      authState.userId = ids.admin;
      const allowed = await getSubmission(
        request(`/api/submissions/${outside.id}`),
        routeParams(outside.id),
      );
      expect(allowed.status).toBe(200);
      expect(await allowed.json()).toMatchObject({ id: outside.id });
    } finally {
      await removeSubmission(outside);
    }
  });

  it("refuses edits, comments and submits on another school's submission", async () => {
    const outside = await createSubmission("write", ids.programmeB, "Other School Bulletin");

    try {
      for (const userId of [ids.hod, ids.coordinator, ids.dean]) {
        authState.userId = userId;
        const edit = await updateSubmission(
          request(`/api/submissions/${outside.id}`, "PUT", { title: "Changed" }),
          routeParams(outside.id),
        );
        expect(edit.status).toBe(403);

        const comment = await createComment(
          request(`/api/submissions/${outside.id}/comments`, "POST", {
            content: "Out-of-scope comment",
            type: "ISSUE",
          }),
          routeParams(outside.id),
        );
        expect(comment.status).toBe(403);

        expect((await transition(outside.id, "SUBMIT")).status).toBe(403);
      }

      expect(
        await prisma.submission.findUniqueOrThrow({
          where: { id: outside.id },
          select: { title: true, currentPhase: true, status: true },
        }),
      ).toEqual({ title: "Other School Bulletin", currentPhase: 1, status: "DRAFT" });
      expect(await prisma.comment.count({ where: { submissionId: outside.id } })).toBe(0);
      expect(
        await prisma.phaseTransition.count({ where: { submissionId: outside.id } }),
      ).toBe(0);
    } finally {
      await removeSubmission(outside);
    }
  });

  it("refuses workflow actions for the wrong role or the wrong phase", async () => {
    const submission = await createSubmission("phase", ids.programmeA, "Phase Gate Bulletin");
    // An unchecked course: a caller with the wrong role must be refused
    // before the GRACE gate is consulted, not told what the course lacks.
    await prisma.course.create({
      data: {
        code: "PGT 101",
        title: "Phase Gate Course",
        units: 2,
        semester: 1,
        level: 100,
        submissionId: submission.id,
      },
    });
    const setStage = (currentPhase: number, status: "DRAFT" | "IN_REVIEW") =>
      prisma.submission.update({
        where: { id: submission.id },
        data: { currentPhase, status },
      });
    const refusals: Array<[userId: string, action: string]> = [];

    try {
      // Phase 1 draft: only the department may submit, and nothing is approved.
      await setStage(1, "DRAFT");
      refusals.push(
        [ids.dean, "SUBMIT"],
        [ids.admin, "SUBMIT"],
        [ids.admin, "APPROVE"],
        [ids.hod, "APPROVE"],
      );
      for (const [userId, action] of refusals.splice(0)) {
        authState.userId = userId;
        const response = await transition(submission.id, action);
        expect({ userId, action, status: response.status }).toEqual({
          userId,
          action,
          status: 403,
        });
        expect(await response.json()).not.toHaveProperty("blockers");
      }

      // Phase 2: only the Dean reviews; the department can no longer edit.
      await setStage(2, "IN_REVIEW");
      refusals.push(
        [ids.hod, "APPROVE"],
        [ids.coordinator, "APPROVE"],
        [ids.admin, "APPROVE"],
        [ids.hod, "SUBMIT"],
      );
      for (const [userId, action] of refusals.splice(0)) {
        authState.userId = userId;
        const response = await transition(submission.id, action, "Remarks");
        expect({ userId, action, status: response.status }).toEqual({
          userId,
          action,
          status: 403,
        });
      }
      authState.userId = ids.hod;
      const lateEdit = await updateSubmission(
        request(`/api/submissions/${submission.id}`, "PUT", { title: "Late edit" }),
        routeParams(submission.id),
      );
      expect(lateEdit.status).toBe(403);

      // Phase 3: Academic Planning owns the record; the Dean and department don't.
      await setStage(3, "IN_REVIEW");
      refusals.push(
        [ids.dean, "APPROVE"],
        [ids.hod, "RETURN"],
        [ids.coordinator, "REJECT"],
      );
      for (const [userId, action] of refusals.splice(0)) {
        authState.userId = userId;
        const response = await transition(submission.id, action, "Remarks");
        expect({ userId, action, status: response.status }).toEqual({
          userId,
          action,
          status: 403,
        });
      }
      authState.userId = ids.dean;
      const deanEdit = await updateSubmission(
        request(`/api/submissions/${submission.id}`, "PUT", { title: "Dean edit" }),
        routeParams(submission.id),
      );
      expect(deanEdit.status).toBe(403);

      // None of the refusals moved the record or wrote a transition.
      expect(
        await prisma.submission.findUniqueOrThrow({
          where: { id: submission.id },
          select: { title: true, currentPhase: true, status: true },
        }),
      ).toEqual({ title: "Phase Gate Bulletin", currentPhase: 3, status: "IN_REVIEW" });
      expect(
        await prisma.phaseTransition.count({ where: { submissionId: submission.id } }),
      ).toBe(0);

      // The right caller at the right phase gets as far as the GRACE gate:
      // the unchecked course stops the approval until it has a passing result.
      authState.userId = ids.admin;
      const unchecked = await transition(submission.id, "APPROVE");
      expect(unchecked.status).toBe(409);
      expect(await unchecked.json()).toMatchObject({
        code: "GRACE_APPROVAL_BLOCKED",
        blockers: { missing: ["PGT 101"] },
      });
      await prisma.course.deleteMany({ where: { submissionId: submission.id } });
      // F3: past GRACE, approving at a later phase still needs every Must fix to pass.
      const incomplete = await transition(submission.id, "APPROVE");
      expect(incomplete.status).toBe(409);
      expect(await incomplete.json()).toMatchObject({ code: "CHECKS_OPEN" });
      await prepareDraftForSubmit(submission.id);
      // N1: and the vetting checklist complete; then it goes to Consolidation.
      expect(await (await transition(submission.id, "APPROVE")).json()).toMatchObject({ code: "CHECKLIST_INCOMPLETE" });
      await vet(submission.id);
      expect((await transition(submission.id, "APPROVE")).status).toBe(200);
      expect(
        await prisma.submission.findUniqueOrThrow({
          where: { id: submission.id },
          select: { currentPhase: true },
        }),
      ).toEqual({ currentPhase: 5 });
    } finally {
      await removeSubmission(submission);
    }
  });

  it("refuses role and account changes by anyone below their tier, and logs each one", async () => {
    const patch = (id: string, body: object) =>
      updateUser(request(`/api/users/${id}`, "PATCH", body), routeParams(id));
    const attempts: Array<[actor: string, target: string, body: object]> = [
      [ids.hod, ids.hod, { role: "SUPER_ADMIN" }],
      [ids.hod, ids.dean, { role: "HOD" }],
      [ids.coordinator, ids.coordinator, { role: "ADMIN" }],
      [ids.dean, ids.hod, { role: "DEAN" }],
      [ids.admin, ids.hod, { role: "SUPER_ADMIN" }],
      [ids.admin, ids.super, { role: "HOD" }],
      [ids.admin, ids.hod, { isActive: false }],
    ];
    const rolesBefore = await prisma.user.findMany({
      select: { id: true, role: true, isActive: true },
      orderBy: { id: "asc" },
    });
    const refusedBefore = await prisma.activityLog.count({
      where: { action: "USER_UPDATE_REFUSED" },
    });

    for (const [actor, target, body] of attempts) {
      authState.userId = actor;
      const response = await patch(target, body);
      expect({ actor, target, status: response.status }).toEqual({
        actor,
        target,
        status: 403,
      });
      const entry = await prisma.activityLog.findFirst({
        where: { action: "USER_UPDATE_REFUSED", actorId: actor, entityId: target },
        orderBy: { createdAt: "desc" },
      });
      expect(entry?.metadata).toMatchObject({ attempted: body });
    }

    expect(
      await prisma.user.findMany({
        select: { id: true, role: true, isActive: true },
        orderBy: { id: "asc" },
      }),
    ).toEqual(rolesBefore);
    expect(
      await prisma.activityLog.count({ where: { action: "USER_UPDATE_REFUSED" } }),
    ).toBe(refusedBefore + attempts.length);
  });
});

// The checks the page runs before Submit are enforced by the server too, so a
// draft with contradictions can't be sent by calling the API directly.
describe("submit validators", () => {
  const cycleId = "submit-validators-cycle";
  const submissionId = "submit-validators-submission";

  beforeAll(async () => {
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "Submit Validators", createdById: ids.super },
    });
  });

  beforeEach(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.submission.create({
      data: {
        id: submissionId,
        title: "Submit Validators Bulletin",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId,
      },
    });
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const submit = () => {
    authState.userId = ids.hod;
    return transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SUBMIT" }),
      }),
      { params: Promise.resolve({ id: submissionId }) },
    );
  };
  const save = (content: object) => {
    authState.userId = ids.hod;
    return updateSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      }),
      { params: Promise.resolve({ id: submissionId }) },
    );
  };
  const refusalCodes = async () => {
    const response = await submit();
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe("SUBMISSION_INCOMPLETE");
    // Every reason is also listed for the page to show.
    expect(body.issues).toEqual(
      expect.arrayContaining(body.readiness.map((item: { message: string }) => item.message)),
    );
    return body.readiness.map((item: { code: string }) => item.code) as string[];
  };
  const stage = () =>
    prisma.submission.findUniqueOrThrow({
      where: { id: submissionId },
      select: { currentPhase: true, status: true },
    });

  it("refuses an empty draft with every reason at once", async () => {
    expect(await refusalCodes()).toEqual(
      expect.arrayContaining([
        // F1: every level is empty and the General Education block is missing.
        "V2:100",
        "V2:400",
        "V5",
        "V26",
        "MISSING_PHILOSOPHY",
        "MISSING_MISSION",
        "MISSING_MINIMUM_DURATION",
        "MISSING_TOTAL_UNITS",
      ]),
    );
    expect(await stage()).toEqual({ currentPhase: 1, status: "DRAFT" });
  });

  it("refuses each contradiction with a specific reason, then submits once it is fixed", async () => {
    await prepareDraftForSubmit(submissionId);
    const fix = (data: object) =>
      prisma.submissionContent.update({ where: { submissionId }, data });

    const total = (await prisma.course.aggregate({ where: { submissionId }, _sum: { units: true } }))._sum.units ?? 0;

    // The audit's case: 203 units declared against the structured courses (V1).
    await fix({ totalUnits: 203 });
    const mismatch = await submit();
    expect(mismatch.status).toBe(409);
    expect((await mismatch.json()).readiness).toEqual([
      {
        code: "V1",
        message: `The Course Structure adds up to ${total} units, but the programme's total says 203.`,
      },
    ]);
    await fix({ totalUnits: total });

    await fix({ minimumCGPA: 7 });
    expect(await refusalCodes()).toEqual(["V26"]);
    // Above 2.00 is a "Please check" for the Head, not a refusal (W6).
    await fix({ minimumCGPA: 2.5 });

    await fix({ philosophy: "Too short to be a philosophy." });
    expect(await refusalCodes()).toEqual(
      expect.arrayContaining(["PHILOSOPHY_LENGTH", "PHILOSOPHY_GRACE_REQUIRED"]),
    );

    // Editing the philosophy after it passed, while claiming a pass in the
    // save, leaves the old result stale: GRACE must be run again.
    expect(
      (await save({ philosophy: `${readyPhilosophy} amended`, philosophyGracePass: true })).status,
    ).toBe(200);
    expect(await refusalCodes()).toEqual(["PHILOSOPHY_GRACE_REQUIRED"]);

    expect(await stage()).toEqual({ currentPhase: 1, status: "DRAFT" });
    expect(await prisma.phaseTransition.count({ where: { submissionId } })).toBe(0);

    // Back to the wording that passed: the draft is clean and submits.
    expect((await save({ philosophy: readyPhilosophy })).status).toBe(200);
    expect((await submit()).status).toBe(200);
    expect(await stage()).toEqual({ currentPhase: 2, status: "IN_REVIEW" });
  });

  it("W6: refuses a minimum CGPA below 2.00 when saving and at Submit", async () => {
    const refused = await save({ minimumCGPA: 1.5 });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "CGPA_OUT_OF_RANGE" });
    expect((await save({ minimumCGPA: 2 })).status).toBe(200);

    // A figure stored before the rule is still caught at Submit.
    await prepareDraftForSubmit(submissionId);
    await prisma.submissionContent.update({ where: { submissionId }, data: { minimumCGPA: 1.5 } });
    expect(await refusalCodes()).toEqual(["V26"]);
  });

  it("F0: Submit to School waits for the cycle's opening date, on the server and the page", async () => {
    await prepareDraftForSubmit(submissionId);
    const opensAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await prisma.reviewCycle.update({ where: { id: cycleId }, data: { submissionsOpenAt: opensAt } });
    try {
      const early = await submit();
      expect(early.status).toBe(409);
      const body = await early.json();
      expect(body.code).toBe("SUBMISSIONS_NOT_OPEN");
      expect(body.error).toMatch(/^Submissions open on \w+day, \w+ \d{1,2}, \d{4}\. Keep working; your draft saves as you go\.$/);
      expect(await stage()).toEqual({ currentPhase: 1, status: "DRAFT" });

      // The page gets the same answer, so it can show the button switched off.
      authState.userId = ids.hod;
      const page = await getSubmission(
        new NextRequest(`http://localhost/api/submissions/${submissionId}`),
        { params: Promise.resolve({ id: submissionId }) },
      );
      const { workflow } = await page.json();
      expect(workflow.actions).toContain("SUBMIT");
      expect(workflow.submitClosed).toEqual({ opensAt: opensAt.toISOString(), message: body.error });

      // DAP opens submissions earlier by moving the date.
      await prisma.reviewCycle.update({
        where: { id: cycleId },
        data: { submissionsOpenAt: new Date(Date.now() - 1000) },
      });
      expect((await submit()).status).toBe(200);
      expect(await stage()).toEqual({ currentPhase: 2, status: "IN_REVIEW" });
    } finally {
      await prisma.reviewCycle.update({ where: { id: cycleId }, data: { submissionsOpenAt: null } });
    }
  });

  it("Q7: a course row and a comment go only once DELETE is typed", async () => {
    const course = await prisma.course.create({
      data: { submissionId, code: "Q7T 101", title: "Typed delete", units: 2, semester: 1, level: 100 },
    });
    const comment = await prisma.comment.create({
      data: { submissionId, authorId: ids.hod, content: "Remove me", phase: 1 },
    });
    authState.userId = ids.hod;
    const removeCourse = (confirm?: string) =>
      deleteCourseRow(
        new NextRequest(`http://localhost/api/courses/${course.id}`, {
          method: "DELETE",
          ...(confirm !== undefined && { body: JSON.stringify({ confirm }) }),
        }),
        { params: Promise.resolve({ id: course.id }) },
      );
    const removeComment = (confirm?: string) =>
      deleteComment(
        new NextRequest(`http://localhost/api/submissions/${submissionId}/comments/${comment.id}`, {
          method: "DELETE",
          ...(confirm !== undefined && { body: JSON.stringify({ confirm }) }),
        }),
        { params: Promise.resolve({ id: submissionId, commentId: comment.id }) },
      );

    const unconfirmed = await removeCourse();
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.json()).toMatchObject({ code: "CONFIRMATION_REQUIRED", confirmText: "DELETE" });
    expect((await removeCourse("Q7T 101")).status).toBe(400);
    expect(await prisma.course.count({ where: { id: course.id } })).toBe(1);
    expect((await removeCourse("delete")).status).toBe(200);
    expect(await prisma.course.count({ where: { id: course.id } })).toBe(0);
    expect(
      await prisma.activityLog.count({ where: { action: "COURSE_DELETED", metadata: { path: ["courseId"], equals: course.id } } }),
    ).toBe(1);

    expect((await removeComment()).status).toBe(400);
    expect(await prisma.comment.count({ where: { id: comment.id } })).toBe(1);
    expect((await removeComment("DELETE")).status).toBe(200);
    expect(await prisma.comment.count({ where: { id: comment.id } })).toBe(0);
  });

  it("never lets a save mark the philosophy as passing GRACE", async () => {
    expect(
      (
        await save({
          philosophy: readyPhilosophy,
          philosophyGracePass: true,
          philosophyGrace: { passed: true, contentHash: philosophyGraceHash(readyPhilosophy) },
        })
      ).status,
    ).toBe(200);
    expect(
      await prisma.submissionContent.findUniqueOrThrow({
        where: { submissionId },
        select: { philosophyGracePass: true, philosophyGrace: true },
      }),
    ).toEqual({ philosophyGracePass: false, philosophyGrace: null });
  });
});

// Who may act at each phase is data, no one clears two gates in a row, and
// Senate closes only with its minute reference.
describe("phase owners and separation of duties", () => {
  const cycleId = "phase-owners-cycle";
  const submissionId = "phase-owners-submission";
  const secondAdmin = "test-admin-2";

  beforeAll(async () => {
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "Phase Owners", createdById: ids.super },
    });
    await prisma.user.create({
      data: {
        id: secondAdmin,
        email: `${secondAdmin}@babcock.edu.ng`,
        firstName: "Second",
        lastName: "Admin",
        role: "ADMIN",
      },
    });
  });

  beforeEach(async () => {
    await prisma.phaseOwner.deleteMany({});
    await prisma.submission.deleteMany({ where: { id: submissionId } });
  });

  afterAll(async () => {
    await prisma.phaseOwner.deleteMany({});
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    await prisma.user.deleteMany({ where: { id: secondAdmin } });
  });

  const act = async (userId: string, action: string, extra: object = {}) => {
    authState.userId = userId;
    const response = await transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...schoolBoardFor(action), ...overrideFor(userId), ...extra }),
      }),
      { params: Promise.resolve({ id: submissionId }) },
    );
    return { status: response.status, body: await response.json() };
  };
  const workflowFor = async (userId: string) => {
    authState.userId = userId;
    const response = await getSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}`),
      { params: Promise.resolve({ id: submissionId }) },
    );
    return { status: response.status, workflow: (await response.json()).workflow };
  };
  const phase = async () =>
    (
      await prisma.submission.findUniqueOrThrow({
        where: { id: submissionId },
        select: { currentPhase: true },
      })
    ).currentPhase;
  const createDraft = async (programmeId: string) => {
    await prisma.submission.create({
      data: {
        id: submissionId,
        title: "Phase Owners Bulletin",
        programmeId,
        createdById: ids.hod,
        cycleId,
      },
    });
  };

  it("lets no single person clear two gates in a row", async () => {
    await createDraft(ids.programmeA);
    await prepareDraftForSubmit(submissionId);
    await vet(submissionId);

    expect((await act(ids.hod, "SUBMIT")).status).toBe(200);
    expect((await act(ids.dean, "APPROVE")).status).toBe(200);
    // R4 (N1): Approve to Consolidation goes from vetting straight to Phase 5.
    expect((await act(ids.admin, "APPROVE")).status).toBe(200);
    expect(await phase()).toBe(5);

    // The admin who cleared Phase 3 can't also clear Phase 5, and the page
    // is told why instead of being offered the button.
    expect(await act(ids.admin, "APPROVE")).toMatchObject({
      status: 403,
      body: { code: "SEPARATION_OF_DUTIES" },
    });
    expect((await workflowFor(ids.admin)).workflow).toMatchObject({
      actions: ["REJECT"],
      clearedPreviousGate: true,
    });
    expect((await workflowFor(secondAdmin)).workflow).toMatchObject({
      actions: ["APPROVE", "REJECT"],
      clearedPreviousGate: false,
    });

    // The Super Admin override is bound by the same rule.
    expect((await act(ids.super, "APPROVE")).status).toBe(200);
    expect(await phase()).toBe(6);

    // N4: approved for Senate, the programme is Consolidated. Senate and the
    // Babcock Press phases act once on the whole bulletin (edition tests), so
    // nobody moves this programme on by itself.
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { status: true } })).toEqual({ status: "APPROVED" });
    expect((await workflowFor(ids.admin)).workflow.actions).toEqual([]);
    for (const user of [ids.admin, secondAdmin, ids.super]) {
      expect(await act(user, "APPROVE", { reference: "SEN/2027/14" })).toMatchObject({ status: 409, body: { code: "CONSOLIDATED" } });
    }
    expect(await phase()).toBe(6);

    // Refusals wrote nothing: one transition per gate that was actually cleared.
    expect(await prisma.phaseTransition.count({ where: { submissionId } })).toBe(4);
  });

  it("follows the phase-owner table, including owners named by user", async () => {
    // Phase 5 (Consolidation) handed from Academic Planning to one named
    // person, here a Dean of another school, without any code change.
    await prisma.phaseOwner.createMany({
      data: [
        ...DEFAULT_PHASE_OWNERS.filter((owner) => owner.phase !== 5),
        { phase: 5, role: null, userId: ids.dean },
      ],
    });
    await createDraft(ids.programmeB);
    await prepareDraftForSubmit(submissionId);
    await prisma.submission.update({
      where: { id: submissionId },
      data: { currentPhase: 5, status: "IN_REVIEW" },
    });

    expect((await act(ids.admin, "APPROVE")).status).toBe(403);
    expect((await workflowFor(ids.admin)).workflow.actions).toEqual([]);

    // The named owner sees and clears a School B bulletin at their phase.
    const owner = await workflowFor(ids.dean);
    expect(owner.status).toBe(200);
    expect(owner.workflow.actions).toEqual(["APPROVE", "REJECT"]);
    expect((await act(ids.dean, "APPROVE")).status).toBe(200);
    expect(await phase()).toBe(6);

    // Past their phase, the bulletin is back outside their reach, and as a
    // Consolidated programme it takes no more steps of its own (N4).
    expect((await workflowFor(ids.dean)).status).toBe(403);
    expect((await act(ids.admin, "APPROVE")).status).toBe(409);
  });
});

// The workflow ledger: one permanent row per state change, written with it.
describe("workflow ledger", () => {
  const cycleId = "ledger-cycle";
  const submissionId = "ledger-submission";
  const guardMigration = join(
    process.cwd(),
    "prisma/migrations/20261105140100_ledger_guards/migration.sql",
  );
  // Raw SQL on its own connection: the guard migration is several statements.
  const sql = async (text: string) => {
    const client = new PgClient({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query(text);
    } finally {
      await client.end();
    }
  };
  const removeGuards = () =>
    sql(`
      DROP TRIGGER IF EXISTS phase_transitions_append_only ON "phase_transitions";
      DROP TRIGGER IF EXISTS submissions_state_requires_ledger ON "submissions";
      DROP FUNCTION IF EXISTS phase_transitions_append_only();
      DROP FUNCTION IF EXISTS submissions_state_requires_ledger();
      DROP FUNCTION IF EXISTS ledger_maintenance_enabled();
    `);

  beforeAll(async () => {
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "Ledger", createdById: ids.super },
    });
  });

  beforeEach(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.submission.create({
      data: {
        id: submissionId,
        title: "Ledger Bulletin",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId,
      },
    });
    await prepareDraftForSubmit(submissionId);
  });

  afterAll(async () => {
    await removeGuards();
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const act = (userId: string, action: string, remarks?: string) => {
    authState.userId = userId;
    return transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...schoolBoardFor(action), remarks, ...overrideFor(userId) }),
      }),
      { params: Promise.resolve({ id: submissionId }) },
    );
  };

  it("writes one row per state change, with the actor's role and the text version", async () => {
    expect((await act(ids.hod, "SUBMIT")).status).toBe(200);
    expect((await act(ids.dean, "APPROVE")).status).toBe(200);
    // R4 (N2): Academic Planning requests revision of the mission.
    expect((await act(ids.admin, "REJECT", "Clarify the mission.")).status).toBe(200);
    // The department revises the text, marks the item fixed and resubmits.
    await prisma.submissionContent.update({
      where: { submissionId },
      data: { mission: "To form graduates of character and service." },
    });
    await prisma.comment.updateMany({ where: { submissionId, type: "REVISION" }, data: { status: "RESOLVED" } });
    expect((await act(ids.hod, "SUBMIT")).status).toBe(200);
    // A refused action leaves no row.
    expect((await act(ids.dean, "APPROVE")).status).toBe(403);

    const ledger = await prisma.phaseTransition.findMany({
      where: { submissionId },
      orderBy: { transitionedAt: "asc" },
      select: {
        id: true,
        action: true,
        fromPhase: true,
        toPhase: true,
        actorRole: true,
        performedById: true,
        contentHash: true,
      },
    });
    expect(ledger.map(({ action, fromPhase, toPhase, actorRole }) => ({
      action,
      fromPhase,
      toPhase,
      actorRole,
    }))).toEqual([
      { action: "SUBMIT", fromPhase: 1, toPhase: 2, actorRole: "HOD" },
      { action: "APPROVE", fromPhase: 2, toPhase: 3, actorRole: "DEAN" },
      { action: "REJECT", fromPhase: 3, toPhase: 4, actorRole: "ADMIN" },
      { action: "SUBMIT", fromPhase: 4, toPhase: 4, actorRole: "HOD" },
    ]);

    // The text version only changes when the text does.
    const [submitted, approved, returned, resubmitted] = ledger.map((row) => row.contentHash);
    expect(submitted).toMatch(/^[0-9a-f]{64}$/);
    expect(approved).toBe(submitted);
    expect(returned).toBe(submitted);
    expect(resubmitted).not.toBe(submitted);
    expect(resubmitted).toBe(await bulletinContentHash(prisma, submissionId));

    // Each ledger row has exactly one Activity Log entry pointing back to it.
    const activity = await prisma.activityLog.findMany({
      where: { entityId: submissionId, action: { startsWith: "SUBMISSION_" } },
      select: { metadata: true },
    });
    expect(
      activity
        .map((entry) => (entry.metadata as { transitionId?: string } | null)?.transitionId)
        .sort(),
    ).toEqual(ledger.map((row) => row.id).sort());
  });

  it("refuses to edit or delete ledger rows, or to move a bulletin without one", async () => {
    await sql(readFileSync(guardMigration, "utf8"));
    try {
      // The workflow itself still works with the guards in place.
      expect((await act(ids.hod, "SUBMIT")).status).toBe(200);
      const row = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId } });

      await expect(
        prisma.phaseTransition.update({ where: { id: row.id }, data: { remarks: "Edited" } }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.phaseTransition.delete({ where: { id: row.id } }),
      ).rejects.toThrow(/append-only/);

      // A phase or status can't be changed directly, but other fields can.
      await expect(
        prisma.submission.update({ where: { id: submissionId }, data: { currentPhase: 5 } }),
      ).rejects.toThrow(/phase_transitions row/);
      await expect(
        prisma.submission.update({ where: { id: submissionId }, data: { status: "APPROVED" } }),
      ).rejects.toThrow(/phase_transitions row/);
      await prisma.submission.update({ where: { id: submissionId }, data: { title: "Renamed" } });

      // A bulletin with history can't be deleted, by the API or by the database.
      authState.userId = ids.super;
      const deletion = await deleteSubmission(
        new NextRequest(`http://localhost/api/submissions/${submissionId}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: submissionId }) },
      );
      expect(deletion.status).toBe(409);
      expect(await deletion.json()).toMatchObject({ code: "HAS_WORKFLOW_HISTORY" });
      await expect(
        prisma.submission.delete({ where: { id: submissionId } }),
      ).rejects.toThrow(/append-only/);

      // Nor can the programme, department or school it sits in, since
      // deleting those deletes the bulletin too. Nothing is removed.
      for (const [remove, unit, id] of [
        [deleteProgramme, "programmes", ids.programmeA],
        [deleteDepartment, "departments", ids.departmentA],
        [deleteSchool, "schools", ids.schoolA],
      ] as const) {
        const refused = await remove(
          new NextRequest(`http://localhost/api/${unit}/${id}`, { method: "DELETE" }),
          { params: Promise.resolve({ id }) },
        );
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({
          code: "HAS_WORKFLOW_HISTORY",
          error: expect.stringContaining("workflow history"),
        });
      }
      expect(await prisma.programme.count({ where: { id: ids.programmeA } })).toBe(1);
      expect(await prisma.school.count({ where: { id: ids.schoolA } })).toBe(1);

      expect(
        await prisma.submission.findUniqueOrThrow({
          where: { id: submissionId },
          select: { currentPhase: true, status: true },
        }),
      ).toEqual({ currentPhase: 2, status: "IN_REVIEW" });
      expect(await prisma.phaseTransition.count({ where: { submissionId } })).toBe(1);

      // A deliberate repair names itself; this also cleans up the test record.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL app.ledger_maintenance = 'on'`;
        await tx.submission.delete({ where: { id: submissionId } });
      });
      expect(await prisma.phaseTransition.count({ where: { submissionId } })).toBe(0);
    } finally {
      await removeGuards();
    }
  });

  it("refuses a programme with bulletins, and archives it once it has none", async () => {
    const programmeId = "ledger-empty-programme";
    await prisma.programme.create({
      data: { id: programmeId, name: "Ledger Empty", code: "LEP", departmentId: ids.departmentA },
    });
    await prisma.submission.create({
      data: {
        id: "ledger-empty-draft",
        title: "Untouched Draft",
        programmeId,
        createdById: ids.hod,
        cycleId,
      },
    });
    const removeProgramme = (confirm?: string) =>
      deleteProgramme(
        new NextRequest(`http://localhost/api/programmes/${programmeId}`, {
          method: "DELETE",
          ...(confirm !== undefined && { body: JSON.stringify({ confirm }) }),
        }),
        { params: Promise.resolve({ id: programmeId }) },
      );
    authState.userId = ids.super;

    // Deleting it would delete the bulletin too, even one that never moved.
    const refused = await removeProgramme("DELETE");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "IN_USE", reasons: ["It has 1 bulletin."] });
    expect(await prisma.submission.count({ where: { id: "ledger-empty-draft" } })).toBe(1);

    await prisma.submission.delete({ where: { id: "ledger-empty-draft" } });
    expect((await removeProgramme()).status).toBe(400);
    expect((await removeProgramme("Ledger Empty")).status).toBe(400);
    expect((await removeProgramme("DELETE")).status).toBe(200);
    expect(await prisma.programme.count({ where: { id: programmeId } })).toBe(0);
    expect(
      await prisma.archivedRecord.findFirstOrThrow({ where: { entityId: programmeId } }),
    ).toMatchObject({ entityType: "PROGRAMME", label: "Ledger Empty" });
  });

  it("deletes a draft only while nothing has been written in it", async () => {
    authState.userId = ids.super;
    const removeDraft = (confirm?: string) =>
      deleteSubmission(
        new NextRequest(`http://localhost/api/submissions/${submissionId}`, {
          method: "DELETE",
          ...(confirm !== undefined && { body: JSON.stringify({ confirm }) }),
        }),
        { params: Promise.resolve({ id: submissionId }) },
      );

    // The prepared draft has courses and written sections.
    const refused = await removeDraft("DELETE");
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("IN_USE");
    expect(await prisma.submission.count({ where: { id: submissionId } })).toBe(1);

    // Emptied, it can go once DELETE is typed.
    await prisma.course.deleteMany({ where: { submissionId } });
    await prisma.comment.deleteMany({ where: { submissionId } });
    await prisma.submissionContent.deleteMany({ where: { submissionId } });
    const unconfirmed = await removeDraft();
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.json()).toMatchObject({ confirmText: "DELETE" });
    expect((await removeDraft("deleted")).status).toBe(400);
    expect((await removeDraft("delete")).status).toBe(200);
    expect(await prisma.submission.count({ where: { id: submissionId } })).toBe(0);
  });
});

describe("Google sign-in", () => {
  it("admits only verified emails an administrator added, in any letter case", async () => {
    const hod = await prisma.user.findUniqueOrThrow({ where: { id: ids.hod } });
    const hd = "babcock.edu.ng";
    expect(
      await allowGoogleSignIn({ email: hod.email.toUpperCase(), email_verified: true, hd }),
    ).toBe(true);
    expect(await allowGoogleSignIn({ email: hod.email, email_verified: false, hd })).toBe(
      "/login?error=not_authorized",
    );
    expect(
      await allowGoogleSignIn({ email: "nobody@babcock.edu.ng", email_verified: true, hd }),
    ).toBe("/login?error=not_authorized");

    const inactive = await prisma.user.findUniqueOrThrow({ where: { id: ids.inactive } });
    expect(await allowGoogleSignIn({ email: inactive.email, email_verified: true, hd })).toBe(
      "/login?error=account_deactivated",
    );
  });

  it("links the session to the existing user id and ends it once deactivated", async () => {
    const hod = await prisma.user.findUniqueOrThrow({ where: { id: ids.hod } });
    const start = 1_000_000;
    const signedIn = await refreshSessionToken({}, { email: hod.email }, start);
    // DEC18: everyone starts waiting for a code; once one is on record the
    // session is verified.
    expect(signedIn).toMatchObject({ userId: ids.hod, checkedAt: start, mfa: "pending" });
    await prisma.mfaVerification.create({
      data: { userId: ids.hod, sessionId: String(signedIn!.sid), method: "AUTHENTICATOR" },
    });
    const token = await refreshSessionToken(signedIn!, undefined, start);
    expect(token).toMatchObject({ userId: ids.hod, checkedAt: start, mfa: "verified" });

    await prisma.user.update({ where: { id: ids.hod }, data: { isActive: false } });
    try {
      // Within the re-check window the token is trusted as is...
      expect(await refreshSessionToken(token!, undefined, start + 1000)).toBe(token);
      // ...after it, a deactivated account loses its session.
      expect(await refreshSessionToken(token!, undefined, start + RECHECK_MS + 1)).toBeNull();
    } finally {
      await prisma.user.update({ where: { id: ids.hod }, data: { isActive: true } });
    }
    expect(
      await refreshSessionToken(token!, undefined, start + RECHECK_MS + 1),
    ).toMatchObject({ userId: ids.hod, checkedAt: start + RECHECK_MS + 1 });
  });
});

// GRACE checks run on save or Submit, never because someone opened a page,
// and the endpoints that spend AI credits are limited per person.
describe("GRACE checks on save and submit", () => {
  const draftCycle = "grace-draft-cycle";
  const reviewCycle = "grace-review-cycle";
  const draftId = "grace-draft-submission";
  const reviewId = "grace-review-submission";
  const words = (count: number, word = "topic") =>
    Array.from({ length: count }, (_, index) => `${word}${index + 1}`).join(" ");
  const learningOutcomes = ["Explain the core ideas of the course"];
  let previousKey: string | undefined;

  beforeAll(async () => {
    // No AI service here: texts under the minimum length get the
    // minimum-length result, which needs no model call.
    previousKey = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "";
    await prisma.reviewCycle.createMany({
      data: [
        { id: draftCycle, name: "GRACE Draft", createdById: ids.super },
        { id: reviewCycle, name: "GRACE Review", createdById: ids.super },
      ],
    });
  });

  beforeEach(async () => {
    await prisma.apiRateLimit.deleteMany({});
    vi.mocked(after).mockClear();
    await prisma.submission.deleteMany({ where: { id: { in: [draftId, reviewId] } } });
    await prisma.submission.create({
      data: {
        id: draftId,
        title: "GRACE Draft Bulletin",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId: draftCycle,
      },
    });
    // With Academic Planning, which the Registry preload leaves alone.
    await prisma.submission.create({
      data: {
        id: reviewId,
        title: "GRACE Review Bulletin",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId: reviewCycle,
        currentPhase: 3,
        status: "IN_REVIEW",
      },
    });
  });

  afterAll(async () => {
    if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousKey;
    await prisma.apiRateLimit.deleteMany({});
    await prisma.submission.deleteMany({ where: { id: { in: [draftId, reviewId] } } });
    await prisma.reviewCycle.deleteMany({ where: { id: { in: [draftCycle, reviewCycle] } } });
  });

  /** A course whose description is saved and queued, as autosave leaves it. */
  const queuedCourse = async (
    submissionId: string,
    code: string,
    courseContent = words(20),
  ) => {
    const course = await prisma.course.create({
      data: { code, title: `Queued ${code}`, units: 2, semester: 1, level: 100, submissionId },
    });
    const contentHash = courseGraceContentHash({
      title: course.title,
      learningOutcomes,
      courseContent,
    })!;
    await prisma.graceAssessment.upsert({
      where: { contentHash },
      update: {},
      create: { contentHash, title: course.title, courseContent, learningOutcomes },
    });
    await prisma.courseDescription.create({
      data: {
        courseId: course.id,
        submissionId,
        courseContent,
        learningOutcomes,
        graceContentHash: contentHash,
      },
    });
    return { course, contentHash };
  };

  const processQueue = (userId: string, submissionId = draftId) => {
    authState.userId = userId;
    return processGraceQueue(
      new NextRequest("http://localhost/api/grace-check/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId }),
      }),
    );
  };

  const submit = () => {
    authState.userId = ids.hod;
    return transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${draftId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SUBMIT" }),
      }),
      { params: Promise.resolve({ id: draftId }) },
    );
  };

  /** Uses up a person's allowance now and in the next window. */
  const exhaust = async (name: keyof typeof AI_RATE_LIMITS, userId: string) => {
    const { limit, windowSeconds } = AI_RATE_LIMITS[name];
    const windowMs = windowSeconds * 1000;
    const window = Math.floor(Date.now() / windowMs);
    for (const w of [window, window + 1]) {
      const key = `${name}:${userId}:${w}`;
      await prisma.apiRateLimit.upsert({
        where: { key },
        update: { count: limit },
        create: { key, count: limit, expiresAt: new Date((w + 1) * windowMs) },
      });
    }
  };

  it("runs and rewrites nothing when a reviewer opens the course list", async () => {
    const { course, contentHash } = await queuedCourse(reviewId, "GQ 101");
    // The text changed after a pass was stored, so that pass is stale.
    const edited = words(20, "edited");
    await prisma.courseDescription.update({
      where: { courseId: course.id },
      data: { courseContent: edited, graceStatus: "COMPLIANT", gracePass: true },
    });
    const before = await prisma.courseDescription.findUniqueOrThrow({
      where: { courseId: course.id },
    });

    for (const reviewer of [ids.admin, ids.dean]) {
      authState.userId = reviewer;
      const list = await listCourses(
        new NextRequest(`http://localhost/api/courses?submissionId=${reviewId}`),
      );
      expect(list.status).toBe(200);
      const listed = ((await list.json()) as Array<{ id: string; description: unknown }>)
        .find((item) => item.id === course.id);
      // Shown as waiting for a check, not as the stale pass.
      expect(listed?.description).toMatchObject({
        graceStatus: "PENDING",
        gracePass: false,
        graceResult: null,
      });

      const progress = await readGraceProgress(
        new NextRequest(`http://localhost/api/grace-check/progress?submissionId=${reviewId}`),
      );
      expect(progress.status).toBe(200);
      expect((await progress.json()).progress).toMatchObject({
        total: 1,
        pending: 1,
        compliant: 0,
        checking: 0,
      });
    }

    // A reviewer who can't edit can't run the queue either.
    const refused = await processQueue(ids.dean, reviewId);
    expect(refused.status).toBe(403);

    // Nothing was queued, claimed or rewritten.
    expect(
      await prisma.courseDescription.findUniqueOrThrow({ where: { courseId: course.id } }),
    ).toEqual(before);
    const editedHash = courseGraceContentHash({
      title: course.title,
      learningOutcomes,
      courseContent: edited,
    })!;
    expect(await prisma.graceAssessment.count({ where: { contentHash: editedHash } })).toBe(0);
    expect(
      (await prisma.graceAssessment.findUniqueOrThrow({ where: { contentHash } })).status,
    ).toBe("PENDING");
    expect(await prisma.apiRateLimit.count()).toBe(0);
  });

  it("lets editors run the queue, records what scored each result, and throttles", async () => {
    const { course, contentHash } = await queuedCourse(draftId, "GQ 201");

    expect((await processQueue(ids.dean)).status).toBe(403);
    expect(
      (await prisma.graceAssessment.findUniqueOrThrow({ where: { contentHash } })).status,
    ).toBe("PENDING");

    const ran = await processQueue(ids.hod);
    expect(ran.status).toBe(200);
    expect(await ran.json()).toMatchObject({ processed: 1 });

    // The stored result names the text, the model and the rubric behind it.
    const assessment = await prisma.graceAssessment.findUniqueOrThrow({ where: { contentHash } });
    expect(assessment.status).toBe("NEEDS_REVISION");
    expect(assessment.result).toMatchObject({
      contentHash,
      modelUsed: null,
      rubricVersion: GRACE_RUBRIC_VERSION,
      passed: false,
    });
    expect(
      await prisma.courseDescription.findUniqueOrThrow({
        where: { courseId: course.id },
        select: { graceStatus: true, graceResult: true },
      }),
    ).toMatchObject({
      graceStatus: "NEEDS_REVISION",
      graceResult: { contentHash, rubricVersion: GRACE_RUBRIC_VERSION },
    });

    // Called directly and repeatedly, the queue stops at the limit.
    await exhaust("graceQueue", ids.hod);
    const throttled = await processQueue(ids.hod);
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(await throttled.json()).toMatchObject({ code: "RATE_LIMITED" });
  });

  it("limits each person separately, per window, and prunes old counts", async () => {
    const { limit } = AI_RATE_LIMITS.graceCheck;
    const now = new Date("2026-11-17T10:00:30.000Z");
    for (let call = 0; call < limit; call += 1) {
      expect((await takeRateLimit("graceCheck", ids.hod, now)).ok).toBe(true);
    }
    expect(await takeRateLimit("graceCheck", ids.hod, now)).toEqual({
      ok: false,
      retryAfterSeconds: 30,
      count: limit + 1,
    });
    // Someone else, and the next window, are unaffected.
    expect((await takeRateLimit("graceCheck", ids.coordinator, now)).ok).toBe(true);
    expect(
      (await takeRateLimit("graceCheck", ids.hod, new Date("2026-11-17T10:01:00.000Z"))).ok,
    ).toBe(true);

    expect(await pruneRateLimits(new Date("2026-11-17T10:01:30.000Z"))).toBe(2);
    expect(await prisma.apiRateLimit.count()).toBe(1);
  });

  it("throttles the single GRACE check without running it", async () => {
    await exhaust("graceCheck", ids.hod);
    authState.userId = ids.hod;
    const response = await checkGrace(
      new NextRequest("http://localhost/api/grace-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "philosophy",
          submissionId: draftId,
          title: "Philosophy",
          content: words(20),
        }),
      }),
    );
    expect(response.status).toBe(429);
    expect(
      await prisma.submissionContent.findUnique({
        where: { submissionId: draftId },
        select: { philosophyGrace: true },
      }),
    ).toBeNull();
  });

  it("starts the waiting checks when Submit is refused for them", async () => {
    const { contentHash } = await queuedCourse(draftId, "GQ 301");
    await prepareDraftForSubmit(draftId);

    const refused = await submit();
    expect(refused.status).toBe(409);
    const body = await refused.json();
    expect(body).toMatchObject({ code: "GRACE_COMPLIANCE_REQUIRED", gracePending: true });
    expect(body.issues).toContain(
      "GRACE checks have started for the courses still waiting. Try submitting again in a few minutes.",
    );

    // The checks run after the response, not while the person waits.
    expect(vi.mocked(after)).toHaveBeenCalledTimes(1);
    expect(
      (await prisma.graceAssessment.findUniqueOrThrow({ where: { contentHash } })).status,
    ).toBe("PENDING");
    const scheduled = vi.mocked(after).mock.calls[0][0] as () => Promise<void>;
    await scheduled();
    expect(
      await prisma.graceAssessment.findUniqueOrThrow({
        where: { contentHash },
        select: { status: true, result: true },
      }),
    ).toMatchObject({
      status: "NEEDS_REVISION",
      result: { contentHash, rubricVersion: GRACE_RUBRIC_VERSION },
    });

    // Over the limit, Submit is still refused but starts nothing more.
    await prisma.course.deleteMany({ where: { submissionId: draftId, code: "GQ 301" } });
    await queuedCourse(draftId, "GQ 302");
    vi.mocked(after).mockClear();
    await exhaust("graceQueue", ids.hod);
    const again = await submit();
    expect(again.status).toBe(409);
    expect((await again.json()).gracePending).toBeUndefined();
    expect(vi.mocked(after)).not.toHaveBeenCalled();
  });

  it("still refuses Submit normally when the checks can't be counted", async () => {
    await prisma.course.deleteMany({ where: { submissionId: draftId } });
    await queuedCourse(draftId, "GQ 401");
    await prepareDraftForSubmit(draftId);
    await prisma.apiRateLimit.deleteMany({});
    vi.mocked(after).mockClear();
    // As on a database where the rate-limit table hasn't been created yet.
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "api_rate_limits" RENAME TO "api_rate_limits_unavailable"',
    );
    try {
      const refused = await submit();
      expect(refused.status).toBe(409);
      const body = await refused.json();
      expect(body.code).toBe("GRACE_COMPLIANCE_REQUIRED");
      expect(body.gracePending).toBeUndefined();
      expect(vi.mocked(after)).not.toHaveBeenCalled();
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "api_rate_limits_unavailable" RENAME TO "api_rate_limits"',
      );
    }
  });
});

describe("Deleting into the Archive", () => {
  type Handler = (
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
  ) => Promise<Response>;
  const remove = (handler: Handler, path: string, id: string, confirm?: string) =>
    handler(
      new NextRequest(`http://localhost${path}/${id}`, {
        method: "DELETE",
        ...(confirm !== undefined && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm }),
        }),
      }),
      { params: Promise.resolve({ id }) },
    );
  const restore = (archiveId: string) =>
    restoreArchived(
      new NextRequest(`http://localhost/api/archive/${archiveId}/restore`, { method: "POST" }),
      { params: Promise.resolve({ id: archiveId }) },
    );
  const archived = (entityId: string) =>
    prisma.archivedRecord.findFirstOrThrow({ where: { entityId } });
  const staffFields = {
    title: "DR",
    gender: "FEMALE",
    surname: "okafor",
    firstName: "ada",
    highestQualification: "PHD",
    academicRank: "LECTURER_I",
    type: "ACADEMIC",
  } as const;

  afterAll(async () => {
    await prisma.archivedRecord.deleteMany({});
    await prisma.submission.deleteMany({ where: { id: { startsWith: "arc-" } } });
    await prisma.reviewCycle.deleteMany({ where: { id: { startsWith: "arc-" } } });
    await prisma.staff.deleteMany({ where: { id: { startsWith: "arc-" } } });
    await prisma.masterCourse.deleteMany({ where: { id: "arc-course" } });
    await prisma.masterCourse.deleteMany({ where: { id: { startsWith: "arc-" } } });
    await prisma.department.deleteMany({ where: { id: { startsWith: "arc-" } } });
    await prisma.school.deleteMany({ where: { id: { startsWith: "arc-" } } });
  });

  it("matches the typed name ignoring case and extra spaces", () => {
    expect(confirmationMatches("  test   SCHOOL a ", "Test School A")).toBe(true);
    expect(confirmationMatches("Test School", "Test School A")).toBe(false);
    expect(confirmationMatches("   ", "   ")).toBe(false);
    expect(confirmationMatches(undefined, "Test School A")).toBe(false);
  });

  it("refuses a school that is still in use, even with DELETE typed", async () => {
    await prisma.school.create({ data: { id: "arc-used", name: "Used School", code: "USD" } });
    await prisma.department.create({
      data: { id: "arc-used-dept", name: "Used Department", code: "USDD", schoolId: "arc-used" },
    });
    authState.userId = ids.super;
    const refused = await remove(deleteSchool, "/api/schools", "arc-used", "DELETE");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      code: "IN_USE",
      reasons: ["It has 1 department."],
    });
    expect(await prisma.school.count({ where: { id: "arc-used" } })).toBe(1);
    expect(await prisma.department.count({ where: { id: "arc-used-dept" } })).toBe(1);
    expect(await prisma.archivedRecord.count({ where: { entityId: "arc-used" } })).toBe(0);
  });

  it("asks for DELETE, then archives an unused school and restores it with the same id", async () => {
    await prisma.school.create({ data: { id: "arc-school", name: "Archive Test School", code: "ARC" } });

    authState.userId = ids.hod;
    expect(
      (await remove(deleteSchool, "/api/schools", "arc-school", "DELETE")).status,
    ).toBe(403);

    authState.userId = ids.super;
    const check = await remove(deleteSchool, "/api/schools", "arc-school");
    expect(check.status).toBe(400);
    expect(await check.json()).toMatchObject({
      code: "CONFIRMATION_REQUIRED",
      confirmText: "DELETE",
    });
    // The school's name is no longer what is asked for, nor a near miss.
    expect((await remove(deleteSchool, "/api/schools", "arc-school", "Archive Test School")).status).toBe(400);
    expect((await remove(deleteSchool, "/api/schools", "arc-school", "delet")).status).toBe(400);
    expect(await prisma.school.count({ where: { id: "arc-school" } })).toBe(1);

    const deleted = await remove(deleteSchool, "/api/schools", "arc-school", "  Delete ");
    expect(deleted.status).toBe(200);
    expect(await prisma.school.count({ where: { id: "arc-school" } })).toBe(0);
    const record = await archived("arc-school");
    expect(record).toMatchObject({
      entityType: "SCHOOL",
      label: "Archive Test School",
      archivedById: ids.super,
    });
    expect(
      await prisma.activityLog.count({ where: { entityId: "arc-school", action: "SCHOOL_DELETED" } }),
    ).toBe(1);

    // Only administrators see the Archive and restore from it.
    authState.userId = ids.hod;
    expect((await listArchive()).status).toBe(403);
    expect((await restore(record.id)).status).toBe(403);

    authState.userId = ids.super;
    expect(await (await listArchive()).json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: record.id, label: "Archive Test School" }),
      ]),
    );
    expect((await restore(record.id)).status).toBe(200);
    expect(await prisma.school.findUniqueOrThrow({ where: { id: "arc-school" } })).toMatchObject({
      name: "Archive Test School",
      code: "ARC",
    });
    expect(await prisma.archivedRecord.count({ where: { id: record.id } })).toBe(0);
    expect(
      await prisma.activityLog.count({ where: { entityId: "arc-school", action: "SCHOOL_RESTORED" } }),
    ).toBe(1);
  });

  it("won't restore before the parent, or over a record that took its code", async () => {
    authState.userId = ids.super;
    await prisma.department.create({
      data: { id: "arc-dept", name: "Archive Test Department", code: "ARCD", schoolId: "arc-school" },
    });
    expect(
      (await remove(deleteDepartment, "/api/departments", "arc-dept", "DELETE")).status,
    ).toBe(200);
    expect(
      (await remove(deleteSchool, "/api/schools", "arc-school", "DELETE")).status,
    ).toBe(200);

    const department = await archived("arc-dept");
    const early = await restore(department.id);
    expect(early.status).toBe(409);
    expect((await early.json()).error).toBe(
      "Its school, Archive Test School, is in the Archive. Restore the school first.",
    );

    // Meanwhile another school took the code.
    await prisma.school.create({ data: { id: "arc-taken", name: "Replacement School", code: "ARC" } });
    const school = await archived("arc-school");
    const clash = await restore(school.id);
    expect(clash.status).toBe(409);
    expect((await clash.json()).error).toMatch(/same name or code/);
    expect(await prisma.archivedRecord.count({ where: { id: school.id } })).toBe(1);

    await prisma.school.delete({ where: { id: "arc-taken" } });
    expect((await restore(school.id)).status).toBe(200);
    expect((await restore(department.id)).status).toBe(200);
    expect(await prisma.department.findUniqueOrThrow({ where: { id: "arc-dept" } })).toMatchObject({
      schoolId: "arc-school",
      code: "ARCD",
    });
  });

  it("keeps the active cycle and any cycle with bulletins", async () => {
    authState.userId = ids.super;
    await prisma.reviewCycle.create({
      data: { id: "arc-cycle", name: "Archive Test Cycle", createdById: ids.super, isActive: false },
    });
    await prisma.reviewCycle.create({
      data: { id: "arc-cycle-used", name: "Used Cycle", createdById: ids.super, isActive: false },
    });
    await prisma.submission.create({
      data: {
        id: "arc-cycle-bulletin",
        title: "Cycle Bulletin",
        programmeId: ids.programmeB,
        createdById: ids.super,
        cycleId: "arc-cycle-used",
      },
    });

    const used = await remove(deleteCycle, "/api/cycles", "arc-cycle-used", "DELETE");
    expect(used.status).toBe(409);
    expect((await used.json()).reasons).toEqual(["It has 1 bulletin."]);

    await prisma.reviewCycle.update({ where: { id: "arc-cycle" }, data: { isActive: true } });
    const active = await remove(deleteCycle, "/api/cycles", "arc-cycle", "DELETE");
    expect(active.status).toBe(409);
    expect((await active.json()).reasons).toEqual([
      "It is the active review cycle. Close it first.",
    ]);
    await prisma.reviewCycle.update({
      where: { id: "arc-cycle" },
      data: { isActive: false, closedAt: new Date() },
    });

    expect(
      (await remove(deleteCycle, "/api/cycles", "arc-cycle", "DELETE")).status,
    ).toBe(200);
    expect((await restore((await archived("arc-cycle")).id)).status).toBe(200);
    expect(await prisma.reviewCycle.findUniqueOrThrow({ where: { id: "arc-cycle" } })).toMatchObject({
      name: "Archive Test Cycle",
      isActive: false,
      createdById: ids.super,
    });
  });

  it("archives a Registry course with its prerequisites, but not one another course needs", async () => {
    authState.userId = ids.super;
    await prisma.masterCourse.create({
      data: { id: "arc-pre", code: "ARC 100", title: "Archive basics", units: 2, level: 100, semester: 1 },
    });
    await prisma.masterCourse.create({
      data: {
        id: "arc-course",
        code: "ARC 200",
        title: "Archive practice",
        units: 3,
        level: 200,
        semester: 2,
        learningOutcomes: ["Restore records"],
        prerequisites: { connect: [{ id: "arc-pre" }] },
      },
    });

    const needed = await remove(deleteMasterCourse, "/api/master-courses", "arc-pre", "DELETE");
    expect(needed.status).toBe(409);
    expect((await needed.json()).reasons).toEqual([
      "It is a prerequisite of 1 other Catalogue course.",
    ]);

    const check = await remove(deleteMasterCourse, "/api/master-courses", "arc-course");
    expect(await check.json()).toMatchObject({ confirmText: "DELETE" });
    expect(
      (await remove(deleteMasterCourse, "/api/master-courses", "arc-course", "delete")).status,
    ).toBe(200);
    expect(await prisma.masterCourse.count({ where: { id: "arc-course" } })).toBe(0);

    expect((await restore((await archived("arc-course")).id)).status).toBe(200);
    expect(
      await prisma.masterCourse.findUniqueOrThrow({
        where: { id: "arc-course" },
        select: { title: true, learningOutcomes: true, prerequisites: { select: { id: true } } },
      }),
    ).toEqual({
      title: "Archive practice",
      learningOutcomes: ["Restore records"],
      prerequisites: [{ id: "arc-pre" }],
    });
  });

  it("lets a department archive its own staff, and only administrators restore them", async () => {
    await prisma.staff.create({
      data: { ...staffFields, id: "arc-staff", departmentId: ids.departmentA },
    });
    await prisma.staff.create({
      data: { ...staffFields, id: "arc-staff-b", departmentId: ids.departmentB },
    });

    authState.userId = ids.hod;
    // Another department's staff are out of reach.
    expect((await remove(deleteStaff, "/api/staff", "arc-staff-b", "DELETE")).status).toBe(403);
    expect(await prisma.staff.count({ where: { id: "arc-staff-b" } })).toBe(1);

    const check = await remove(deleteStaff, "/api/staff", "arc-staff");
    expect(await check.json()).toMatchObject({
      code: "CONFIRMATION_REQUIRED",
      confirmText: "DELETE",
    });
    expect((await remove(deleteStaff, "/api/staff", "arc-staff", "DELETE")).status).toBe(200);
    expect(await prisma.staff.count({ where: { id: "arc-staff" } })).toBe(0);

    const record = await archived("arc-staff");
    expect((await restore(record.id)).status).toBe(403);
    authState.userId = ids.super;
    expect((await restore(record.id)).status).toBe(200);
    expect(await prisma.staff.findUniqueOrThrow({ where: { id: "arc-staff" } })).toMatchObject({
      surname: "okafor",
      departmentId: ids.departmentA,
      academicRank: "LECTURER_I",
    });
  });
});

// Photos reach only signed-in users, an upload must really be an image of
// 4MB or less before it costs an AI review, and a bulletin's dean and HOD
// photos must be ones uploaded to the app.
describe("Photos", () => {
  const staffId = "test-photo-staff";
  const cycleId = "test-photo-cycle";
  const submissionId = "test-photo-submission";
  const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });

  const upload = (path: string, file: File, fields: Record<string, string> = {}) => {
    const form = new FormData();
    form.append("image", file);
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    return new NextRequest(`http://localhost${path}`, { method: "POST", body: form });
  };
  const staffUpload = (file: File) =>
    uploadStaffPhoto(upload(`/api/staff/${staffId}/image`, file), routeParams(staffId));
  const deanUpload = (file: File) =>
    uploadSubmissionPhoto(
      upload(`/api/submissions/${submissionId}/image`, file, { role: "dean" }),
      routeParams(submissionId),
    );
  // An AI photo review is counted before it runs, so no count means no review.
  const reviewsStarted = async () =>
    (
      await prisma.apiRateLimit.aggregate({
        where: { key: { startsWith: `imageReview:${ids.hod}:` } },
        _sum: { count: true },
      })
    )._sum.count ?? 0;

  const savePhotos = (programmeInfo: object) =>
    updateSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: { programmeInfo } }),
      }),
      routeParams(submissionId),
    );
  const savedPhotos = async () =>
    (await prisma.submissionContent.findUnique({ where: { submissionId } }))?.programmeInfo;

  beforeAll(async () => {
    await prisma.staff.create({
      data: {
        id: staffId,
        title: "DR",
        gender: "MALE",
        surname: "Photo",
        firstName: "Test",
        highestQualification: "PHD",
        academicRank: "LECTURER_I",
        departmentId: ids.departmentA,
      },
    });
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "Photo Cycle", createdById: ids.super },
    });
    await prisma.submission.create({
      data: {
        id: submissionId,
        title: "Photo Submission",
        programmeId: ids.programmeA,
        createdById: ids.hod,
        cycleId,
      },
    });
  });

  beforeEach(async () => {
    // With no AI key the review answers "not configured", so a photo that
    // passes the file checks stops there and never reaches storage.
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await prisma.apiRateLimit.deleteMany({});
    authState.userId = ids.hod;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("serves stored photos only to signed-in users", async () => {
    authState.userId = null;
    const key = ["submissions", submissionId, "dean.jpg"];
    const signedOut = await readStoredFile(
      new NextRequest(`http://localhost/api/files/${key.join("/")}`),
      { params: Promise.resolve({ key }) },
    );
    expect(signedOut.status).toBe(401);

    authState.userId = ids.hod;
    const escape = await readStoredFile(
      new NextRequest("http://localhost/api/files/x"),
      { params: Promise.resolve({ key: ["..", "secret"] }) },
    );
    expect(escape.status).toBe(404);
  });

  it("refuses a file that isn't an image before any AI review", async () => {
    const fakes = [
      new File(["just some text"], "photo.jpg", { type: "image/jpeg" }),
      new File([Buffer.from("GIF89a\x01\x00\x01\x00")], "photo.png", { type: "image/png" }),
      new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "photo.webp", { type: "image/webp" }),
    ];
    for (const file of fakes) {
      const response = await staffUpload(file);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("This file isn't a JPG, PNG or WEBP image.");
    }

    // A JPEG's first bytes followed by junk still fails: it must decode.
    const broken = new File(
      [Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)])],
      "photo.jpg",
      { type: "image/jpeg" },
    );
    expect((await staffUpload(broken)).status).toBe(400);
    // DAP, December 3, 2026: the Head can't change the Dean's photo at all;
    // their own Head of Department photo is refused for not being an image.
    expect((await deanUpload(fakes[0])).status).toBe(403);
    expect(
      (await uploadSubmissionPhoto(upload(`/api/submissions/${submissionId}/image`, fakes[0], { role: "hod" }), routeParams(submissionId))).status,
    ).toBe(400);

    expect(await reviewsStarted()).toBe(0);
    const staff = await prisma.staff.findUnique({ where: { id: staffId } });
    expect(staff?.imageUrl).toBeNull();
  });

  it("refuses a photo over 4MB", async () => {
    const oversized = new File(
      [Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(4 * 1024 * 1024)])],
      "photo.jpg",
      { type: "image/jpeg" },
    );
    const response = await staffUpload(oversized);
    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe("File too large. Maximum size is 4MB.");
    expect(await reviewsStarted()).toBe(0);
  });

  it("sends a real image on to the AI review, labelled as what it really is", async () => {
    // DAP, December 3, 2026: a small grey photo is refused before any AI review.
    const grey = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#777777" } }).png().toBuffer();
    const refused = await staffUpload(new File([new Uint8Array(grey)], "grey.png", { type: "image/png" }));
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/too small/);
    expect(await reviewsStarted()).toBe(0);

    // A passport-style size and white background reach the review.
    const png = await sharp({
      create: { width: 600, height: 800, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();

    // A PNG the browser calls a JPEG is still accepted as a PNG.
    for (const file of [
      new File([new Uint8Array(png)], "photo.png", { type: "image/png" }),
      new File([new Uint8Array(png)], "photo.jpg", { type: "image/jpeg" }),
    ]) {
      const response = await staffUpload(file);
      expect(response.status).toBe(503);
      expect((await response.json()).error).toMatch(/not configured/);
    }
    expect(await reviewsStarted()).toBe(2);
  });

  it("saves only dean and HOD photos that were uploaded to the app", async () => {
    const appPhoto = `/api/files/submissions/${submissionId}/dean.jpg?v=1`;

    for (const outside of [
      "https://example.com/dean.jpg",
      "http://169.254.169.254/latest/meta-data/",
      "/api/files/../../secret",
      "data:image/png;base64,AAAA",
    ]) {
      const refused = await savePhotos({ deanImageUrl: outside });
      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ code: "PHOTO_NOT_UPLOADED" });
    }
    expect(await savedPhotos()).toBeUndefined();

    expect((await savePhotos({ deanImageUrl: appPhoto, hodImageUrl: "" })).status).toBe(200);
    expect(await savedPhotos()).toMatchObject({ deanImageUrl: appPhoto });

    // An older record keeps an address it already had, so it can still be
    // saved, but that address can't be swapped for another outside one.
    const older = "https://old-storage.example/object/public/hod.jpg";
    await prisma.submissionContent.update({
      where: { submissionId },
      data: { programmeInfo: { deanImageUrl: appPhoto, hodImageUrl: older } },
    });
    expect((await savePhotos({ deanImageUrl: appPhoto, hodImageUrl: older })).status).toBe(200);
    const swapped = await savePhotos({
      deanImageUrl: appPhoto,
      hodImageUrl: "https://example.com/other.jpg",
    });
    expect(swapped.status).toBe(400);
    expect((await swapped.json()).error).toBe(
      "The HOD's photo has to be uploaded here. Upload it again, then save.",
    );
    expect(await savedPhotos()).toMatchObject({ hodImageUrl: older });
  });
});

// Staff sign in with their babcock.edu.ng account. A personal Google account
// gets in only during a Super Admin's logged, time-boxed exception, and can
// never hold an admin role.
describe("University sign-in and exceptions", () => {
  const hd = "babcock.edu.ng";
  const personalId = "test-personal-hod";
  const personalEmail = "personal.hod@gmail.com";
  const legacyAdminId = "test-personal-super";
  const legacyAdminEmail = "personal.super@gmail.com";
  const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });
  const daysFromNow = (days: number) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(
      new Date(Date.now() + days * 86_400_000),
    );
  const grant = (id: string, body: object) =>
    putSignInException(
      new NextRequest(`http://localhost/api/users/${id}/sign-in-exception`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      routeParams(id),
    );
  const end = (id: string) =>
    deleteSignInException(
      new NextRequest(`http://localhost/api/users/${id}/sign-in-exception`, { method: "DELETE" }),
      routeParams(id),
    );
  const actions = async (entityId: string) =>
    (
      await prisma.activityLog.findMany({
        where: { entityId, action: { startsWith: "SIGN_IN" } },
        orderBy: { createdAt: "asc" },
      })
    ).map((entry) => entry.action);

  beforeAll(async () => {
    await prisma.user.createMany({
      data: [
        {
          id: personalId,
          email: personalEmail,
          firstName: "Personal",
          lastName: "Hod",
          role: "HOD",
          schoolId: ids.schoolA,
          departmentId: ids.departmentA,
        },
        // A personal Super Admin from before sign-in was limited.
        {
          id: legacyAdminId,
          email: legacyAdminEmail,
          firstName: "Personal",
          lastName: "Super",
          role: "SUPER_ADMIN",
          signInExceptionUntil: new Date(Date.now() + 86_400_000),
        },
      ],
    });
  });

  it("admits a university address only when Google says it is a university account", async () => {
    const hod = await prisma.user.findUniqueOrThrow({ where: { id: ids.hod } });
    expect(await allowGoogleSignIn({ email: hod.email, email_verified: true, hd })).toBe(true);
    expect(await allowGoogleSignIn({ email: hod.email, email_verified: true })).toBe(
      "/login?error=personal_account",
    );
  });

  it("lets a personal account in only during its exception, and logs each sign-in", async () => {
    const google = { email: personalEmail, email_verified: true };
    expect(await allowGoogleSignIn(google)).toBe("/login?error=personal_account");

    authState.userId = ids.super;
    const granted = await grant(personalId, { reason: "Awaiting a university account", until: daysFromNow(10) });
    expect(granted.status).toBe(200);
    expect(await granted.json()).toMatchObject({ signInExceptionReason: "Awaiting a university account" });

    expect(await allowGoogleSignIn(google)).toBe(true);
    const signedIn = Date.now();
    const token = await refreshSessionToken({}, google, signedIn);
    expect(token).toMatchObject({ userId: personalId });
    expect(
      await refreshSessionToken(token!, undefined, signedIn + RECHECK_MS + 1),
    ).toMatchObject({ userId: personalId });

    // Ending it signs them out at the next session re-check.
    expect((await end(personalId)).status).toBe(200);
    expect(await refreshSessionToken(token!, undefined, signedIn + RECHECK_MS + 1)).toBeNull();
    expect(await allowGoogleSignIn(google)).toBe("/login?error=personal_account");
    expect((await end(personalId)).status).toBe(409);

    // An exception that has run out also ends the session.
    await prisma.user.update({
      where: { id: personalId },
      data: { signInExceptionUntil: new Date(signedIn + 60_000) },
    });
    expect(await refreshSessionToken(token!, undefined, signedIn + RECHECK_MS + 1)).toBeNull();

    expect(await actions(personalId)).toEqual([
      "SIGN_IN_EXCEPTION_GRANTED",
      "SIGN_IN_VIA_EXCEPTION",
      "SIGN_IN_EXCEPTION_ENDED",
    ]);
    const grantEntry = await prisma.activityLog.findFirstOrThrow({
      where: { entityId: personalId, action: "SIGN_IN_EXCEPTION_GRANTED" },
    });
    expect(grantEntry.actorId).toBe(ids.super);
    expect(grantEntry.metadata).toMatchObject({
      email: personalEmail,
      reason: "Awaiting a university account",
    });
  });

  it("never lets a personal account act as an admin, exception or not", async () => {
    const google = { email: legacyAdminEmail, email_verified: true };
    expect(await allowGoogleSignIn(google)).toBe("/login?error=personal_account_admin");

    // A session from before the change ends at its next re-check.
    const start = Date.now();
    const token = { userId: legacyAdminId, checkedAt: start };
    expect(await refreshSessionToken(token, undefined, start + RECHECK_MS + 1)).toBeNull();
  });

  it("lets only a Super Admin grant an exception, for a personal non-admin account, up to 90 days", async () => {
    const body = { reason: "Visiting examiner", until: daysFromNow(30) };

    authState.userId = ids.admin;
    expect((await grant(personalId, body)).status).toBe(403);
    expect((await end(personalId)).status).toBe(403);

    authState.userId = ids.super;
    expect((await grant(ids.hod, body)).status).toBe(400);
    expect((await grant(legacyAdminId, body)).status).toBe(400);
    expect((await grant(personalId, { ...body, reason: "  " })).status).toBe(400);
    expect((await grant(personalId, { ...body, until: daysFromNow(-1) })).status).toBe(400);
    const tooLong = await grant(personalId, { ...body, until: daysFromNow(91) });
    expect(tooLong.status).toBe(400);
    expect((await tooLong.json()).error).toMatch(/at most 90 days/);
    expect((await grant(personalId, { ...body, until: daysFromNow(90) })).status).toBe(200);

    const saved = await prisma.user.findUniqueOrThrow({ where: { id: personalId } });
    expect(saved.signInExceptionGrantedById).toBe(ids.super);
    expect(saved.signInExceptionUntil!.getTime()).toBeGreaterThan(Date.now() + 89 * 86_400_000);
  });

  it("keeps admin roles off personal accounts when adding or changing users", async () => {
    authState.userId = ids.super;
    const form = new FormData();
    form.set("firstName", "Gmail");
    form.set("lastName", "Admin");
    form.set("email", "gmail.admin@gmail.com");
    form.set("role", "ADMIN");
    expect(await adminCreateUser(null, form)).toEqual({
      error:
        "Academic Planning Admin and Super Administrator accounts must use a babcock.edu.ng email address.",
    });
    expect(await prisma.user.count({ where: { email: "gmail.admin@gmail.com" } })).toBe(0);

    for (const role of ["ADMIN", "SUPER_ADMIN"]) {
      const refused = await updateUser(
        new NextRequest(`http://localhost/api/users/${personalId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        }),
        routeParams(personalId),
      );
      expect(refused.status).toBe(403);
      expect((await refused.json()).error).toMatch(/must use a babcock\.edu\.ng email address/);
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: personalId } })).role).toBe("HOD");
    expect(
      await prisma.activityLog.count({
        where: { entityId: personalId, action: "USER_UPDATE_REFUSED" },
      }),
    ).toBe(2);
  });

  it("gives existing personal accounts outside the admin roles 30 days at rollout, once", async () => {
    const migration = readFileSync(
      join(process.cwd(), "prisma/migrations/20261119090000_add_sign_in_exceptions/migration.sql"),
      "utf8",
    );
    const run = async () => {
      const client = new PgClient({ connectionString: process.env.DATABASE_URL });
      await client.connect();
      try {
        await client.query(migration);
      } finally {
        await client.end();
      }
    };
    await prisma.user.createMany({
      data: [
        { id: "rollout-dean", email: "rollout.dean@yahoo.com", firstName: "Rollout", lastName: "Dean", role: "DEAN", schoolId: ids.schoolA },
        { id: "rollout-inactive", email: "rollout.inactive@gmail.com", firstName: "Rollout", lastName: "Inactive", role: "HOD", isActive: false, departmentId: ids.departmentA },
        { id: "rollout-admin", email: "rollout.admin@gmail.com", firstName: "Rollout", lastName: "Admin", role: "ADMIN" },
      ],
    });
    const universityBefore = await prisma.user.findUniqueOrThrow({ where: { id: ids.hod } });
    const personalBefore = await prisma.user.findUniqueOrThrow({ where: { id: personalId } });

    await run();
    await run();

    const dean = await prisma.user.findUniqueOrThrow({ where: { id: "rollout-dean" } });
    const days = (dean.signInExceptionUntil!.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
    expect(dean.signInExceptionReason).toBe(
      "Existing account when sign-in was limited to babcock.edu.ng accounts",
    );
    expect(await actions("rollout-dean")).toEqual(["SIGN_IN_EXCEPTION_GRANTED"]);
    const logged = await prisma.activityLog.findFirstOrThrow({ where: { entityId: "rollout-dean" } });
    expect(Math.abs(logged.createdAt.getTime() - Date.now())).toBeLessThan(60_000);

    // Not inactive accounts, admins, university accounts, or anyone who
    // already has an exception.
    for (const id of ["rollout-inactive", "rollout-admin"]) {
      expect((await prisma.user.findUniqueOrThrow({ where: { id } })).signInExceptionUntil).toBeNull();
      expect(await actions(id)).toEqual([]);
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.hod } })).signInExceptionUntil).toEqual(
      universityBefore.signInExceptionUntil,
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: personalId } })).signInExceptionUntil).toEqual(
      personalBefore.signInExceptionUntil,
    );
  });
});

// Academic Planning Admins and Super Admins enter an authenticator code at
// every sign-in. Time is fixed here so codes are predictable.
describe("Two-step verification for admins", () => {
  const adminId = "mfa-admin";
  const adminEmail = "mfa-admin@babcock.edu.ng";
  const start = new Date("2026-11-19T10:00:05.000Z");
  const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });
  const call = (handler: (request: NextRequest) => Promise<Response>, path: string, body?: object) =>
    handler(
      new NextRequest(`http://localhost${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      }),
    );
  const setup = () => startTwoStepSetup();
  const confirm = (code: string) => call(confirmTwoStepSetup, "/api/mfa/setup/confirm", { code });
  const verify = (code: string) => call(verifyTwoStepCode, "/api/mfa/verify", { code });
  const renew = (code: string) => call(renewRecoveryCodes, "/api/mfa/recovery-codes", { code });
  const reset = (id: string, confirmText?: string) =>
    resetTwoStep(
      new NextRequest(`http://localhost/api/users/${id}/mfa`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        ...(confirmText !== undefined && { body: JSON.stringify({ confirm: confirmText }) }),
      }),
      routeParams(id),
    );
  /** Signs in as the test admin: a new sign-in id, still waiting for a code. */
  const signIn = (sessionId: string, mfa: "pending" | "verified" = "pending") => {
    authState.userId = adminId;
    authState.sessionId = sessionId;
    authState.mfa = mfa;
  };
  const at = (seconds: number) => vi.setSystemTime(new Date(start.getTime() + seconds * 1000));
  const codeFor = (secret: string, offsetSteps = 0) =>
    totpCode(base32Decode(secret), totpStep(Date.now()) + offsetSteps);
  const logged = (action: string) =>
    prisma.activityLog.count({ where: { entityId: adminId, action } });
  const storedSecret = async () =>
    (
      await prisma.user.findUniqueOrThrow({
        where: { id: adminId },
        select: { mfaSecret: true, mfaEnabledAt: true, mfaLastUsedStep: true },
      })
    );

  let secret = "";
  let recoveryCodes: string[] = [];

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    await prisma.user.create({
      data: { id: adminId, email: adminEmail, firstName: "Mfa", lastName: "Admin", role: "ADMIN" },
    });
  });

  beforeEach(async () => {
    await prisma.apiRateLimit.deleteMany({});
    vi.mocked(after).mockClear();
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("starts every admin sign-in waiting for a code, and keeps admin APIs shut until then", async () => {
    const hod = await prisma.user.findUniqueOrThrow({ where: { id: ids.hod } });
    const adminToken = await refreshSessionToken({}, { email: adminEmail }, Date.now());
    expect(adminToken).toMatchObject({ userId: adminId, mfa: "pending" });
    expect(adminToken!.sid).toMatch(/^[0-9a-f-]{36}$/);
    const again = await refreshSessionToken({}, { email: adminEmail }, Date.now());
    expect(again!.sid).not.toBe(adminToken!.sid);
    // DEC18: a Head's sign-in waits for a code too.
    expect(await refreshSessionToken({}, { email: hod.email }, Date.now())).toMatchObject({
      userId: ids.hod,
      mfa: "pending",
    });

    // Pending, or "verified" in the cookie with nothing on record: refused.
    for (const mfa of ["pending", "verified"] as const) {
      signIn("mfa-unchecked", mfa);
      expect(await getApiUser()).toBeNull();
      const gate = await requireApiUser(["ADMIN"]);
      expect(gate.ok).toBe(false);
      if (!gate.ok) {
        expect(gate.response.status).toBe(401);
        expect(await gate.response.json()).toMatchObject({ code: "MFA_REQUIRED" });
      }
      const me = await getCurrentUser();
      expect(me.status).toBe(401);
      expect(await me.json()).toMatchObject({ code: "MFA_REQUIRED" });
      expect((await listFullUsers()).status).toBe(401);
    }

    // DEC18: every role uses it; a Head with no code on record is refused too.
    authState.userId = ids.hod;
    authState.sessionId = "mfa-unchecked-hod";
    authState.mfa = "verified";
    expect(await getApiUser()).toBeNull();
  });

  it("sets up the app with a QR code and the first code, and gives ten recovery codes once", async () => {
    signIn("mfa-sign-in-1");
    expect(await verify("123456")).toMatchObject({ status: 409 });

    const savedKey = process.env.MFA_ENCRYPTION_KEY;
    delete process.env.MFA_ENCRYPTION_KEY;
    try {
      const unavailable = await setup();
      expect(unavailable.status).toBe(503);
      expect(await unavailable.json()).toMatchObject({ code: "MFA_NOT_CONFIGURED" });
    } finally {
      process.env.MFA_ENCRYPTION_KEY = savedKey;
    }

    const first = await (await setup()).json();
    expect(first.qrCode).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(first.account).toBe(adminEmail);
    const firstSecret = first.secret.replace(/ /g, "");

    // Each start makes a new secret; the earlier one stops working.
    const second = await setup();
    expect(second.status).toBe(200);
    secret = (await second.json()).secret.replace(/ /g, "");
    expect(secret).not.toBe(firstSecret);
    const stored = await storedSecret();
    expect(stored.mfaSecret).toMatch(/^v1\./);
    expect(stored.mfaSecret).not.toContain(secret);
    expect(stored.mfaEnabledAt).toBeNull();

    expect((await confirm("12345")).status).toBe(400);
    const stale = await confirm(codeFor(firstSecret));
    expect(stale.status).toBe(400);
    expect(await stale.json()).toMatchObject({ code: "WRONG_CODE" });

    const confirmed = await confirm(codeFor(secret));
    expect(confirmed.status).toBe(200);
    recoveryCodes = (await confirmed.json()).recoveryCodes;
    expect(recoveryCodes).toHaveLength(10);
    for (const code of recoveryCodes) expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);

    const rows = await prisma.mfaRecoveryCode.findMany({ where: { userId: adminId } });
    expect(rows).toHaveLength(10);
    for (const row of rows) expect(recoveryCodes).not.toContain(row.codeHash);
    expect((await storedSecret()).mfaEnabledAt).toEqual(start);
    expect(
      await prisma.mfaVerification.findUnique({ where: { sessionId: "mfa-sign-in-1" } }),
    ).toMatchObject({ userId: adminId, method: "AUTHENTICATOR" });
    expect(await logged("MFA_ENABLED")).toBe(1);
    expect(vi.mocked(after)).toHaveBeenCalled();

    // Until the session cookie catches up, the sign-in still reads as
    // pending; once it does, this sign-in counts as checked.
    expect(await getApiUser()).toBeNull();
    signIn("mfa-sign-in-1", "verified");
    expect((await getApiUser())?.id).toBe(adminId);
    // And the set-up can't start again.
    expect((await setup()).status).toBe(409);
    expect(await (await readTwoStepStatus()).json()).toMatchObject({ recoveryCodesLeft: 10 });

    // The encrypted secret never leaves the database in a user record.
    expect(await prisma.user.findUnique({ where: { id: adminId } })).not.toHaveProperty("mfaSecret");
    authState.userId = ids.super;
    authState.sessionId = undefined;
    authState.mfa = "verified";
    const users = await (await listFullUsers()).json();
    const listed = users.find((user: { id: string }) => user.id === adminId);
    expect(listed.mfaEnabledAt).not.toBeNull();
    expect(JSON.stringify(users)).not.toContain(stored.mfaSecret);
  });

  it("follows the database for the session state, for 12 hours at most", async () => {
    const pending = { userId: adminId, sid: "mfa-sign-in-1", mfa: "pending" as const, checkedAt: Date.now() };
    expect(await refreshSessionToken(pending, undefined, Date.now())).toMatchObject({
      mfa: "verified",
      mfaVerifiedAt: start.getTime(),
    });
    expect(
      await refreshSessionToken({ ...pending, sid: "mfa-someone-else" }, undefined, Date.now()),
    ).toMatchObject({ mfa: "pending" });
    expect(
      await refreshSessionToken(pending, undefined, start.getTime() + MFA_SESSION_MS + 1),
    ).toMatchObject({ mfa: "pending" });

    // An admin session from before two-step verification signs in again.
    expect(
      await refreshSessionToken({ userId: adminId, checkedAt: Date.now() }, undefined, Date.now()),
    ).toBeNull();
    // DEC18: so does anyone else's.
    expect(
      await refreshSessionToken({ userId: ids.hod, checkedAt: Date.now() }, undefined, Date.now()),
    ).toBeNull();

    signIn("mfa-sign-in-1", "verified");
    at(MFA_SESSION_MS / 1000 + 1);
    try {
      expect(await getApiUser()).toBeNull();
    } finally {
      at(0);
    }
  });

  it("accepts each code once, refuses wrong ones, and limits tries", async () => {
    signIn("mfa-sign-in-2");
    // The set-up used this 30-second code already.
    const reused = await verify(codeFor(secret));
    expect(reused.status).toBe(400);
    expect(await reused.json()).toMatchObject({ code: "CODE_ALREADY_USED" });

    at(30);
    const valid = new Set([-1, 0, 1].map((offset) => codeFor(secret, offset)));
    const wrong = ["000000", "111111", "222222"].find((code) => !valid.has(code))!;
    expect(await (await verify(wrong)).json()).toMatchObject({ code: "WRONG_CODE" });

    const ok = await verify(` ${codeFor(secret).slice(0, 3)} ${codeFor(secret).slice(3)} `);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ method: "AUTHENTICATOR" });
    expect(await logged("MFA_VERIFIED")).toBe(1);
    expect((await storedSecret()).mfaLastUsedStep).toBe(totpStep(Date.now()));

    signIn("mfa-sign-in-3");
    expect(await (await verify(codeFor(secret))).json()).toMatchObject({ code: "CODE_ALREADY_USED" });

    // Two sign-ins racing with the same new code: only one gets in.
    await prisma.apiRateLimit.deleteMany({});
    at(45);
    const racing = codeFor(secret, 1);
    const [first, second] = await Promise.all(
      ["mfa-race-1", "mfa-race-2"].map(async (sessionId) => {
        signIn(sessionId);
        return verify(racing);
      }),
    );
    expect([first.status, second.status].sort()).toEqual([200, 400]);
    expect(
      await prisma.mfaVerification.count({ where: { sessionId: { in: ["mfa-race-1", "mfa-race-2"] } } }),
    ).toBe(1);

    // Five tries per five minutes; the first refusal is logged and emailed.
    signIn("mfa-sign-in-3");
    await prisma.apiRateLimit.deleteMany({});
    vi.mocked(after).mockClear();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await verify(wrong)).status).toBe(400);
    }
    const limited = await verify(codeFor(secret, 1));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect((await verify(codeFor(secret, 1))).status).toBe(429);
    expect(await logged("MFA_LOCKED")).toBe(1);
    expect(vi.mocked(after)).toHaveBeenCalledTimes(1);
    expect(await prisma.mfaVerification.findUnique({ where: { sessionId: "mfa-sign-in-3" } })).toBeNull();
  });

  it("lets a recovery code in once, and new codes replace the old ones", async () => {
    signIn("mfa-sign-in-4");
    const used = await verify(recoveryCodes[0].toLowerCase().replace("-", " "));
    expect(used.status).toBe(200);
    expect(await used.json()).toMatchObject({ method: "RECOVERY_CODE", recoveryCodesLeft: 9 });
    expect(
      await prisma.mfaVerification.findUnique({ where: { sessionId: "mfa-sign-in-4" } }),
    ).toMatchObject({ method: "RECOVERY_CODE" });
    expect(await logged("MFA_RECOVERY_CODE_USED")).toBe(1);

    signIn("mfa-sign-in-5");
    expect(await (await verify(recoveryCodes[0])).json()).toMatchObject({ code: "WRONG_CODE" });

    // Making new codes needs a checked sign-in and a current app code.
    expect(await (await renew(codeFor(secret, 1))).json()).toMatchObject({ code: "MFA_REQUIRED" });
    signIn("mfa-sign-in-4", "verified");
    expect((await renew("12")).status).toBe(400);
    at(90);
    const renewed = await renew(codeFor(secret));
    expect(renewed.status).toBe(200);
    const fresh: string[] = (await renewed.json()).recoveryCodes;
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(recoveryCodes[1]);
    expect(await logged("MFA_RECOVERY_CODES_RENEWED")).toBe(1);
    expect(await (await readTwoStepStatus()).json()).toMatchObject({ recoveryCodesLeft: 10 });

    signIn("mfa-sign-in-6");
    expect((await verify(recoveryCodes[1])).status).toBe(400);
    expect((await verify(fresh[0])).status).toBe(200);
  });

  it("lets another Super Admin reset it, with the email typed, ending admin access at once", async () => {
    authState.userId = ids.super;
    authState.sessionId = undefined;
    authState.mfa = "verified";
    const own = await reset(ids.super, `${ids.super}@babcock.edu.ng`);
    expect(own.status).toBe(403);
    expect(await own.json()).toMatchObject({ code: "OWN_ACCOUNT" });

    authState.userId = ids.admin;
    expect((await reset(adminId, adminEmail)).status).toBe(403);

    authState.userId = ids.super;
    expect(await (await reset(adminId)).json()).toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect((await reset(adminId, "someone@babcock.edu.ng")).status).toBe(400);
    expect(await storedSecret()).toMatchObject({ mfaEnabledAt: start });

    const done = await reset(adminId, `  ${adminEmail.toUpperCase()} `);
    expect(done.status).toBe(200);
    expect((await done.json()).endedSessions).toBeGreaterThanOrEqual(4);
    expect(await storedSecret()).toEqual({ mfaSecret: null, mfaEnabledAt: null, mfaLastUsedStep: null });
    expect(await prisma.mfaRecoveryCode.count({ where: { userId: adminId } })).toBe(0);
    expect(await prisma.mfaVerification.count({ where: { userId: adminId } })).toBe(0);
    expect(
      await prisma.activityLog.count({ where: { entityId: adminId, action: "MFA_RESET", actorId: ids.super } }),
    ).toBe(1);
    expect(vi.mocked(after)).toHaveBeenCalled();
    expect((await reset(adminId, adminEmail)).status).toBe(409);

    // Their checked sign-in no longer counts; they set the app up again.
    signIn("mfa-sign-in-4", "verified");
    expect(await getApiUser()).toBeNull();
    expect(
      await refreshSessionToken(
        { userId: adminId, sid: "mfa-sign-in-4", mfa: "verified", mfaVerifiedAt: Date.now(), checkedAt: 0 },
        undefined,
        Date.now(),
      ),
    ).toMatchObject({ mfa: "pending" });
    expect((await setup()).status).toBe(200);
  });

  it("adds its columns and tables with a migration that can run twice", async () => {
    const migration = readFileSync(
      join(process.cwd(), "prisma/migrations/20261119150000_add_two_step_verification/migration.sql"),
      "utf8",
    );
    const client = new PgClient({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query(migration);
      await client.query(migration);
      const columns = await client.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = 'users' AND column_name LIKE 'mfa%' ORDER BY column_name`,
      );
      expect(columns.rows.map((row) => row.column_name)).toEqual([
        "mfaEnabledAt",
        "mfaLastUsedStep",
        "mfaSecret",
      ]);
      const tables = await client.query(
        `SELECT to_regclass('mfa_recovery_codes') AS codes, to_regclass('mfa_verifications') AS checks`,
      );
      expect(tables.rows[0]).toEqual({ codes: "mfa_recovery_codes", checks: "mfa_verifications" });
    } finally {
      await client.end();
    }
  });
});

// The brief's proof of Priority 1: on a fresh draft (the same empty baseline
// as the 43 untouched drafts), reproduce each defect class found in the
// Nursing Science, Law and Economics test records and show it is refused
// before the bulletin can advance; then take the clean draft through every
// phase with the database's ledger guards switched on.
describe("Priority 1 proof on a fresh draft", () => {
  const cycleId = "proof-cycle";
  const draftId = "proof-draft";
  const outsideId = "proof-outside-draft";
  const guardMigration = join(
    process.cwd(),
    "prisma/migrations/20261105140100_ledger_guards/migration.sql",
  );
  const sql = async (text: string) => {
    const client = new PgClient({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query(text);
    } finally {
      await client.end();
    }
  };
  const removeGuards = () =>
    sql(`
      DROP TRIGGER IF EXISTS phase_transitions_append_only ON "phase_transitions";
      DROP TRIGGER IF EXISTS submissions_state_requires_ledger ON "submissions";
      DROP FUNCTION IF EXISTS phase_transitions_append_only();
      DROP FUNCTION IF EXISTS submissions_state_requires_ledger();
      DROP FUNCTION IF EXISTS ledger_maintenance_enabled();
    `);

  const act = (userId: string, action: string, extra: object = {}, id = draftId) => {
    authState.userId = userId;
    return transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...schoolBoardFor(action), ...overrideFor(userId), ...extra }),
      }),
      { params: Promise.resolve({ id }) },
    );
  };
  const save = (userId: string, content: object) => {
    authState.userId = userId;
    return updateSubmission(
      new NextRequest(`http://localhost/api/submissions/${draftId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      }),
      { params: Promise.resolve({ id: draftId }) },
    );
  };
  const open = (userId: string, id = draftId) => {
    authState.userId = userId;
    return getSubmission(new NextRequest(`http://localhost/api/submissions/${id}`), {
      params: Promise.resolve({ id }),
    });
  };
  const submitAsDepartment = async () => {
    const response = await act(ids.hod, "SUBMIT");
    const body = await response.json();
    return {
      status: response.status,
      code: body.code as string | undefined,
      reasons: ((body.readiness ?? []) as { code: string; message: string }[]),
      blockers: body.blockers,
    };
  };
  const state = () =>
    prisma.submission.findUniqueOrThrow({
      where: { id: draftId },
      select: { currentPhase: true, status: true },
    });
  const ledgerRows = () => prisma.phaseTransition.count({ where: { submissionId: draftId } });

  beforeAll(async () => {
    await removeGuards();
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "Priority 1 proof", createdById: ids.super },
    });
    await prisma.submission.createMany({
      data: [
        { id: draftId, title: "Proof Draft", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
        { id: outsideId, title: "Other School Draft", programmeId: ids.programmeB, createdById: ids.super, cycleId },
      ],
    });
    // The real database guards: the ledger is append-only, and a bulletin's
    // phase changes only together with its ledger row.
    await sql(readFileSync(guardMigration, "utf8"));
  });

  afterAll(async () => {
    await removeGuards();
    await prisma.activityLog.deleteMany({ where: { entityId: { in: [draftId, outsideId] } } });
    await prisma.staff.deleteMany({ where: { id: "proof-staff-other" } });
    await prisma.submission.deleteMany({ where: { id: { in: [draftId, outsideId] } } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  it("refuses a blank draft and names every empty required field", async () => {
    const blank = await submitAsDepartment();
    expect(blank.status).toBe(409);
    expect(blank.code).toBe("SUBMISSION_INCOMPLETE");
    expect(blank.reasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        "V2:100",
        "MISSING_PHILOSOPHY",
        "MISSING_MINIMUM_DURATION",
        "V26",
        "MISSING_TOTAL_UNITS",
      ]),
    );
    expect(await state()).toEqual({ currentPhase: 1, status: "DRAFT" });
    expect(await ledgerRows()).toBe(0);
  });

  it("refuses each defect from the test records at Submit, with its reason", async () => {
    await prepareDraftForSubmit(draftId);
    const course = await prisma.course.findFirstOrThrow({
      where: { submissionId: draftId, code: "RDY 101" },
      include: { description: true },
    });
    const total = (await prisma.course.aggregate({ where: { submissionId: draftId }, _sum: { units: true } }))._sum.units ?? 0;
    const refusedFor = async (code: string, detail?: string) => {
      const result = await submitAsDepartment();
      expect(result.status, code).toBe(409);
      const reason = result.reasons.find((item) => item.code === code);
      expect(reason, code).toBeDefined();
      if (detail) expect(reason?.message).toContain(detail);
    };

    // Nursing Science: 203 declared units against the course structure.
    await prisma.submissionContent.update({ where: { submissionId: draftId }, data: { totalUnits: 203 } });
    await refusedFor("V1", "203");
    await prisma.submissionContent.update({ where: { submissionId: draftId }, data: { totalUnits: total } });

    // A CGPA outside the 5-point scale.
    await prisma.submissionContent.update({ where: { submissionId: draftId }, data: { minimumCGPA: 7.5 } });
    await refusedFor("V26", "between 2.00 and 5.00");
    await prisma.submissionContent.update({ where: { submissionId: draftId }, data: { minimumCGPA: 2.5 } });

    // Law: staff with rank OTHER and no job title.
    await prisma.staff.create({
      data: {
        id: "proof-staff-other",
        title: "DR",
        gender: "MALE",
        surname: "Nameless",
        firstName: "Rank",
        highestQualification: "PHD",
        academicRank: "OTHER",
        departmentId: ids.departmentA,
      },
    });
    await refusedFor("V19:title", "Nameless");
    await prisma.staff.delete({ where: { id: "proof-staff-other" } });

    // A philosophy written for another programme.
    const wrongPhilosophy = [
      "This philosophy belongs to Test Programme B and the graduates it forms.",
      ...Array.from({ length: 150 }, (_, index) => `idea${index + 1}`),
    ].join(" ");
    const { philosophy, philosophyGrace } = await prisma.submissionContent.findUniqueOrThrow({
      where: { submissionId: draftId },
    });
    await prisma.submissionContent.update({
      where: { submissionId: draftId },
      data: { philosophy: wrongPhilosophy },
    });
    await refusedFor("PHILOSOPHY_OTHER_PROGRAMME", "Test Programme B");
    await prisma.submissionContent.update({
      where: { submissionId: draftId },
      data: { philosophy, philosophyGrace: philosophyGrace ?? undefined },
    });

    // Economics: course descriptions that failed GRACE.
    await prisma.courseDescription.update({
      where: { courseId: course.id },
      data: { graceStatus: "NEEDS_REVISION", gracePass: false },
    });
    const failing = await submitAsDepartment();
    expect(failing).toMatchObject({
      status: 409,
      code: "GRACE_COMPLIANCE_REQUIRED",
      blockers: { needsRevision: [course.code] },
    });
    await prisma.courseDescription.update({
      where: { courseId: course.id },
      data: { graceStatus: "COMPLIANT", gracePass: true },
    });

    // A course description changed after its GRACE pass (a stale check).
    await prisma.courseDescription.update({
      where: { courseId: course.id },
      data: { courseContent: `${course.description!.courseContent} edited` },
    });
    expect(await submitAsDepartment()).toMatchObject({
      status: 409,
      blockers: { changed: [course.code] },
    });
    await prisma.courseDescription.update({
      where: { courseId: course.id },
      data: { courseContent: course.description!.courseContent },
    });

    // Script stored in the Regulations is refused on save (security test 4).
    const unsafe = await save(ids.hod, {
      sectionF: { content: '<p>Rules</p><img src=x onerror="alert(1)">' },
    });
    expect(unsafe.status).toBe(400);
    expect(await unsafe.json()).toMatchObject({ code: "UNSAFE_MARKUP" });
    expect(
      (await prisma.submissionContent.findUniqueOrThrow({ where: { submissionId: draftId } }))
        .sectionF,
    ).toBeNull();
    expect(
      (await save(ids.hod, { sectionF: { content: "<p>Students <strong>must</strong> attend.</p>" } }))
        .status,
    ).toBe(200);

    // None of this moved the draft or wrote to the ledger.
    expect(await state()).toEqual({ currentPhase: 1, status: "DRAFT" });
    expect(await ledgerRows()).toBe(0);
  });

  it("lets the clean draft through, and only the right caller in the right school act", async () => {
    // Opening a bulletin never runs or queues a GRACE check.
    const checksBefore = await prisma.graceAssessment.count();
    expect((await open(ids.admin)).status).toBe(200);
    expect(await prisma.graceAssessment.count()).toBe(checksBefore);

    const submitted = await act(ids.hod, "SUBMIT");
    expect(submitted.status).toBe(200);
    expect(await state()).toEqual({ currentPhase: 2, status: "IN_REVIEW" });

    // Wrong school: another school's bulletin can't be read or moved.
    expect((await open(ids.hod, outsideId)).status).toBe(403);
    expect((await open(ids.dean, outsideId)).status).toBe(403);
    expect((await act(ids.hod, "SUBMIT", {}, outsideId)).status).toBe(403);
    // Wrong role and wrong phase: only the Dean reviews Phase 2.
    expect((await act(ids.hod, "APPROVE")).status).toBe(403);
    expect((await act(ids.coordinator, "APPROVE")).status).toBe(403);
    expect((await act(ids.admin, "APPROVE")).status).toBe(403);
    expect(await state()).toEqual({ currentPhase: 2, status: "IN_REVIEW" });
  });

  it("takes it through every phase with no one clearing two gates in a row", async () => {
    const course = await prisma.course.findFirstOrThrow({ where: { submissionId: draftId, code: "RDY 101" } });

    expect((await act(ids.dean, "APPROVE")).status).toBe(200); // 2 -> 3
    // R4 (N1): with the vetting checklist complete, Approve to Consolidation.
    await vet(draftId);
    expect((await act(ids.admin, "APPROVE")).status).toBe(200); // 3 -> 5

    // The audit's "one actor cleared five phases": refused at the second gate.
    const again = await act(ids.admin, "APPROVE");
    expect(again.status).toBe(403);
    expect(await again.json()).toMatchObject({ code: "SEPARATION_OF_DUTIES" });

    // Item 2: a failing GRACE result stops every approval, not only Submit.
    await prisma.courseDescription.update({
      where: { courseId: course.id },
      data: { graceStatus: "NEEDS_REVISION", gracePass: false },
    });
    const gated = await act(ids.super, "APPROVE");
    expect(gated.status).toBe(409);
    expect(await gated.json()).toMatchObject({ code: "GRACE_APPROVAL_BLOCKED" });
    await prisma.courseDescription.update({
      where: { courseId: course.id },
      data: { graceStatus: "COMPLIANT", gracePass: true },
    });

    expect((await act(ids.super, "APPROVE")).status).toBe(200); // 5 -> 6, Consolidated
    expect(await state()).toEqual({ currentPhase: 6, status: "APPROVED" });

    // N4: Senate and the Babcock Press phases act once on the whole bulletin
    // (tests/integration/edition.test.ts); the programme takes no more steps.
    for (const user of [ids.admin, ids.super]) {
      expect((await act(user, "APPROVE", { reference: "SEN/2026/11/07" })).status).toBe(409);
    }
  });

  it("wrote exactly one permanent ledger row per state change", async () => {
    const ledger = await prisma.phaseTransition.findMany({
      where: { submissionId: draftId },
      orderBy: { transitionedAt: "asc" },
    });
    // Submit plus three approvals (vetting goes straight to Consolidation, R4;
    // Consolidated at 6, N4); refusals wrote nothing.
    expect(ledger.map((row) => [row.fromPhase, row.toPhase])).toEqual([
      [1, 2],
      [2, 3],
      [3, 5],
      [5, 6],
    ]);
    for (const [index, row] of ledger.entries()) {
      expect(row.actorRole, `row ${index}`).not.toBeNull();
      expect(row.contentHash, `row ${index}`).toMatch(/^[0-9a-f]{64}$/);
      if (index > 0) expect(row.performedById).not.toBe(ledger[index - 1].performedById);
    }
    expect(ledger.every((row) => row.graceOverride === null)).toBe(true);

    // No edit or delete path: the database refuses them.
    await expect(
      prisma.phaseTransition.updateMany({ where: { submissionId: draftId }, data: { remarks: "edited" } }),
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.phaseTransition.deleteMany({ where: { submissionId: draftId } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.submission.delete({ where: { id: draftId } })).rejects.toThrow(
      /append-only/,
    );
    // And a bulletin's phase can't change without its ledger row.
    await expect(
      prisma.submission.update({ where: { id: draftId }, data: { currentPhase: 1, status: "DRAFT" } }),
    ).rejects.toThrow(/phase_transitions row/);
    expect(await ledgerRows()).toBe(4);
    expect(await state()).toEqual({ currentPhase: 6, status: "APPROVED" });
  });
});

// D4: each phase is locked to its owner on the server. Anyone else who may
// step in (a Super Administrator anywhere, an Academic Planning admin at
// School Board Harmonisation) acts only through a flagged override with a
// reason of at least 20 characters. A Head of Department never can.
describe("phase overrides (D4)", () => {
  const cycleId = "d4-cycle";
  const submissionId = "d4-submission";

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "D4 overrides", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "D4 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    await prepareDraftForSubmit(submissionId);
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const act = (userId: string, action: string, extra: object = {}) => {
    authState.userId = userId;
    return transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...schoolBoardFor(action), ...extra }),
      }),
      { params: Promise.resolve({ id: submissionId }) },
    );
  };
  const workflowFor = async (userId: string) => {
    authState.userId = userId;
    const response = await getSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}`),
      { params: Promise.resolve({ id: submissionId }) },
    );
    return (await response.json()).workflow;
  };

  it("asks a Super Administrator for a 20-character reason outside their own phase", async () => {
    expect((await workflowFor(ids.hod)).override).toBeNull();
    expect(await workflowFor(ids.super)).toMatchObject({ actions: ["SUBMIT"], override: { minLength: 20 } });

    const bare = await act(ids.super, "SUBMIT");
    expect(bare.status).toBe(403);
    expect(await bare.json()).toMatchObject({ code: "OVERRIDE_REASON_REQUIRED" });
    const short = await act(ids.super, "SUBMIT", { override: { reason: "Head is unavailable" } }); // 19
    expect(short.status).toBe(403);
    expect(await prisma.phaseTransition.count({ where: { submissionId } })).toBe(0);
  });

  it("lets the owner act without one, and never lets a Head of Department approve", async () => {
    expect((await act(ids.hod, "SUBMIT")).status).toBe(200);
    const row = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId, toPhase: 2 } });
    expect(row.phaseOverride).toBeNull();

    expect((await act(ids.hod, "APPROVE", { override: { reason: "I would like to approve my own work." } })).status).toBe(403);
  });

  it("flags an Academic Planning admin's override at Phase 2 on the ledger and in the log", async () => {
    expect((await workflowFor(ids.dean)).override).toBeNull();
    expect(await workflowFor(ids.admin)).toMatchObject({ override: { minLength: 20 } });
    expect((await act(ids.admin, "APPROVE")).status).toBe(403);

    const reason = "The Dean is on leave until January; approved on the Deputy Vice-Chancellor's instruction.";
    expect((await act(ids.admin, "APPROVE", { override: { reason } })).status).toBe(200);
    const row = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId, toPhase: 3 } });
    expect(row.phaseOverride).toEqual({ reason, role: "ADMIN" });
    const log = await prisma.activityLog.findFirstOrThrow({
      where: { action: "SUBMISSION_APPROVE", entityId: submissionId },
      orderBy: { createdAt: "desc" },
    });
    expect(log.description).toContain("Phase override");
    expect(log.metadata).toMatchObject({ flagged: true, phaseOverride: { reason } });

    // The programme shows it.
    authState.userId = ids.hod;
    const page = await (
      await getSubmission(new NextRequest(`http://localhost/api/submissions/${submissionId}`), {
        params: Promise.resolve({ id: submissionId }),
      })
    ).json();
    expect(page.phaseTransitions.find((t: { toPhase: number }) => t.toPhase === 3).phaseOverride).toEqual({
      reason,
      role: "ADMIN",
    });
  });
});

// G6: a course the department removes stays removed, even when the Registry
// is uploaded again; W1: the General Education block can't be changed or
// removed by a department.
describe("removed courses stay removed (G6) and General Education is locked (W1)", () => {
  const cycleId = "g6-cycle";
  const submissionId = "g6-submission";

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "G6", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "G6 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    await prisma.masterCourse.createMany({
      data: [
        { id: "g6-gst", code: "GST 118", title: "Locked general course", units: 2, type: "GST_NUC", ownership: "INSTITUTIONAL", level: 100, semester: 1 },
        { id: "g6-dept", code: "GXZ 201", title: "Departmental registry course", units: 3, type: "CORE", ownership: "DEPARTMENT", level: 200, semester: 2, ownerDeptId: ids.departmentA },
      ],
    });
    await prisma.programmeCourse.create({ data: { programmeId: ids.programmeA, courseId: "g6-dept" } });
    await preloadRegistryCoursesForSubmission(submissionId);
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    await prisma.programmeCourse.deleteMany({ where: { courseId: { in: ["g6-gst", "g6-dept"] } } });
    await prisma.masterCourse.deleteMany({ where: { id: { in: ["g6-gst", "g6-dept"] } } });
  });

  const row = (code: string) =>
    prisma.course.findUnique({ where: { code_submissionId: { code, submissionId } } });
  const call = <T,>(handler: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<T>, id: string, method: string, body: object) => {
    authState.userId = ids.hod;
    return handler(
      new Request(`http://localhost/api/courses/${id}`, { method, body: JSON.stringify(body) }),
      { params: Promise.resolve({ id }) },
    );
  };

  it("keeps a removed Registry course out of the draft when the Registry is preloaded again", async () => {
    const course = await row("GXZ 201");
    expect(course).not.toBeNull();
    expect(((await call(deleteCourseRow, course!.id, "DELETE", { confirm: "DELETE" })) as Response).status).toBe(200);
    expect(await row("GXZ 201")).toBeNull();
    expect(
      (await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } })).dismissedRegistryCourseIds,
    ).toEqual(["g6-dept"]);

    // A later Registry upload, and reading the list, leave it out.
    await preloadRegistryCoursesForSubmission(submissionId);
    authState.userId = ids.hod;
    await listCourses(new Request(`http://localhost/api/courses?submissionId=${submissionId}`));
    expect(await row("GXZ 201")).toBeNull();

    // Adding it back on purpose clears the mark.
    authState.userId = ids.hod;
    const added = await createCourseRow(
      new Request("http://localhost/api/courses", {
        method: "POST",
        body: JSON.stringify({ submissionId, code: "GXZ 201", title: "Departmental registry course", units: 3, semester: 2, level: 200, masterCourseId: "g6-dept" }),
      }),
    );
    expect(added.status).toBe(201);
    expect(
      (await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } })).dismissedRegistryCourseIds,
    ).toEqual([]);
  });

  it("puts in the section 6.1 block for the programme's levels, and no other GST course", async () => {
    // GST 118 is a GST course outside the block and not linked to the programme.
    expect(await row("GST 118")).toBeNull();
    const block = await prisma.course.findMany({
      where: { submissionId, code: { in: GENERAL_EDUCATION_BLOCK.map((course) => course.code) } },
      select: { code: true, level: true },
    });
    // The test programme has no length, so it runs 100 to 400 level: 29 courses,
    // the AI course included (it isn't a computing programme; December 2, 2026).
    expect(block).toHaveLength(29);
    expect(block.some((course) => course.level === 500)).toBe(false);
  });

  it("refuses a department's change or removal of a General Education row, even one not in the Registry yet", async () => {
    const gst = await row("BU-GST 126");
    expect(gst).toMatchObject({ masterCourseId: null, units: 3, level: 100, semester: 2 });
    const removed = (await call(deleteCourseRow, gst!.id, "DELETE", { confirm: "DELETE" })) as Response;
    expect(removed.status).toBe(403);
    expect(await removed.json()).toMatchObject({ code: "GENERAL_EDUCATION_LOCKED" });
    const changed = (await call(updateCourseRow, gst!.id, "PATCH", { units: 2 })) as Response;
    expect(changed.status).toBe(403);
    // Saving it unchanged (the course table saves every row) is fine.
    const same = (await call(updateCourseRow, gst!.id, "PATCH", { code: "BU-GST 126", units: 3, semester: 2, level: 100 })) as Response;
    expect(same.status).toBe(200);
    expect(await row("BU-GST 126")).toMatchObject({ units: 3 });

    // The list marks it locked.
    authState.userId = ids.hod;
    const listed = (await (await listCourses(new Request(`http://localhost/api/courses?submissionId=${submissionId}`))).json()) as {
      code: string;
      isGeneralEducation: boolean;
    }[];
    expect(listed.find((course) => course.code === "BU-GST 126")).toMatchObject({ isGeneralEducation: true });
    expect(listed.find((course) => course.code === "GXZ 201")).toMatchObject({ isGeneralEducation: false });
  });

  it("pre-fills a draft from file 02 rows, starting details from the Registry, and only adds (E1)", async () => {
    await prisma.masterCourse.update({
      where: { id: "g6-dept" },
      data: { courseContent: "Registry description.", learningOutcomes: ["Describe the registry"] },
    });
    const draftId = "e1-submission";
    await prisma.reviewCycle.create({ data: { id: "e1-cycle", name: "E1", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: draftId, title: "E1 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId: "e1-cycle" },
    });
    try {
      const rows = [
        { rowNumber: 2, programmeCode: "TPA", programmeName: "Test", level: 200, semester: 2, code: "GXZ 201", title: "x", units: 3, status: "C", option: null },
        { rowNumber: 3, programmeCode: "TPA", programmeName: "Test", level: 300, semester: null, code: "GXZ 399", title: "industrial attachment", units: 6, status: "E", option: null },
        { rowNumber: 4, programmeCode: "TPA", programmeName: "Test", level: 100, semester: 1, code: "BU-GST 105", title: "Use of Library & Study Skills", units: 2, status: "C", option: null },
      ];
      const registry = await loadRegistryCourses(prisma, ["GXZ 201", "GXZ 399", ...GENERAL_EDUCATION_BLOCK.map((course) => course.code)]);
      const plan = planCourseStructure({ levels: [100, 200, 300, 400], rows, registry, existing: [] });
      const applied = await applyCourseStructure(prisma, { id: draftId, programmeId: ids.programmeA }, plan);
      expect(applied.added).toBe(31);
      expect(applied.descriptions).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.course.findUnique({
          where: { code_submissionId: { code: "GXZ 201", submissionId: draftId } },
          include: { description: true },
        }),
      ).toMatchObject({ masterCourseId: "g6-dept", title: "Departmental registry course", description: { courseContent: "Registry description." } });
      expect(
        await prisma.course.findUnique({ where: { code_submissionId: { code: "GXZ 399", submissionId: draftId } } }),
      ).toMatchObject({ masterCourseId: null, semester: null, units: 6, status: "ELECTIVE", title: "Industrial Attachment" });

      // Running it again adds nothing and changes nothing.
      const existing = await prisma.course.findMany({ where: { submissionId: draftId }, select: { code: true, title: true } });
      const again = planCourseStructure({ levels: [100, 200, 300, 400], rows, registry, existing });
      expect(again.courses).toEqual([]);
      expect((await applyCourseStructure(prisma, { id: draftId, programmeId: ids.programmeA }, again)).added).toBe(0);

      // A Registry course linked to the programme but not in file 02 stays
      // out, even when a later Registry upload preloads the draft.
      await prisma.masterCourse.create({
        data: { id: "e1-extra", code: "GXZ 488", title: "Linked elsewhere", units: 2, type: "CORE", ownership: "DEPARTMENT", level: 400, semester: 1, ownerDeptId: ids.departmentA },
      });
      await prisma.programmeCourse.create({ data: { programmeId: ids.programmeA, courseId: "e1-extra" } });
      const outside = await registryLinksOutside(prisma, ids.programmeA, new Set(existing.map((course) => course.code)));
      expect(outside.map((course) => course.code)).toContain("GXZ 488");
      expect(await keepRegistryLinksOut(prisma, draftId, outside.map((course) => course.id))).toBe(outside.length);
      expect(await keepRegistryLinksOut(prisma, draftId, outside.map((course) => course.id))).toBe(0);
      await preloadRegistryCoursesForSubmission(draftId);
      expect(await prisma.course.findUnique({ where: { code_submissionId: { code: "GXZ 488", submissionId: draftId } } })).toBeNull();
    } finally {
      await prisma.submission.delete({ where: { id: draftId } });
      await prisma.reviewCycle.delete({ where: { id: "e1-cycle" } });
      await prisma.programmeCourse.deleteMany({ where: { courseId: "e1-extra" } });
      await prisma.masterCourse.deleteMany({ where: { id: "e1-extra" } });
    }
  });
});

// C1 and C3: the section 4.6 calendar loaded into a cycle, and the deadlines
// each person sees on launch day (Thursday, November 26, 2026).
describe("cycle calendar (C1) and countdowns (C3)", () => {
  const cycleId = "calendar-cycle";
  const submissionId = "calendar-submission";
  const settings = JSON.parse(
    readFileSync(join(process.cwd(), "data/calendar/2027-2031.json"), "utf8"),
  ) as CalendarSettings;

  beforeAll(async () => {
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "2027-2031 Bulletin Development Cycle (test)", createdById: ids.super, isActive: true },
    });
    await prisma.submission.create({
      data: { id: submissionId, title: "Calendar Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
  });

  afterAll(async () => {
    vi.useRealTimers();
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const deadlinesFor = async (userId: string, query = "") => {
    authState.userId = userId;
    const response = await getDeadlines(new NextRequest(`http://localhost/api/calendar/desk${query}`));
    expect(response.status).toBe(200);
    return response.json();
  };

  it("loads the calendar, sets when Submit opens, and can be loaded again without touching extensions", async () => {
    const loaded = await prisma.$transaction((tx) => applyCalendarSettings(tx, cycleId, settings));
    expect(loaded).toEqual({ phases: 10, checkpoints: 17, holidays: 6, quietPeriods: 1 });
    const cycle = await prisma.reviewCycle.findUniqueOrThrow({ where: { id: cycleId } });
    // F0: midnight WAT on Monday, January 11, 2027.
    expect(cycle.submissionsOpenAt?.toISOString()).toBe("2027-01-10T23:00:00.000Z");
    expect(cycle.workingWeek).toEqual(["MON", "TUE", "WED", "THU", "FRI"]);

    await prisma.cycleExtension.create({
      data: {
        cycleId,
        scope: "DEPARTMENT",
        targetId: ids.departmentB,
        phase: 1,
        newDueAt: new Date("2027-02-12T00:00:00Z"),
        reason: "Test extension",
        approvedById: ids.admin,
      },
    });
    await prisma.$transaction((tx) => applyCalendarSettings(tx, cycleId, settings));
    expect(await prisma.cyclePhase.count({ where: { cycleId } })).toBe(10);
    expect(await prisma.cycleCheckpoint.count({ where: { cycleId } })).toBe(17);
    expect(await prisma.cycleExtension.count({ where: { cycleId } })).toBe(1);
  });

  it("shows each person their own deadline on launch day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Launch day: Departmental Drafting starts (re-planned on December 17, 2026).
    vi.setSystemTime(new Date("2027-01-11T08:00:00+01:00"));
    // Two-step checks last 12 hours, so the sessions are verified "today".
    for (const id of [ids.hod, ids.dean]) {
      await prisma.mfaVerification.upsert({
        where: { sessionId: `session-${id}` },
        create: { userId: id, sessionId: `session-${id}`, method: "AUTHENTICATOR", verifiedAt: new Date() },
        update: { verifiedAt: new Date() },
      });
    }
    try {
      const head = await deadlinesFor(ids.hod);
      expect(head.cycle.id).toBe(cycleId);
      expect(head.desk).toMatchObject({
        label: "Departmental Drafting",
        headline: "59 days left",
        nextLine: "Next: Submissions open on Monday, January 11, 2027 (today)",
        workingDaysLine: "43 working days left",
        statusLabel: "On track",
      });
      expect(head.phases).toBeUndefined();
      expect(head.programmes.map((item: { submissionId: string }) => item.submissionId)).toContain(submissionId);
      // G1: each programme with its honest progress and where to continue.
      const mine = head.programmes.find((item: { submissionId: string }) => item.submissionId === submissionId);
      expect(mine.progress).toMatchObject({ totalSections: 8 });
      // T2: the status comes with its reason in words.
      expect(mine.countdown.statusReason).toMatch(/^(On track|Keep an eye on it|At risk|Overdue): /);
      expect(typeof mine.progress.percentage).toBe("number");

      const dean = await deadlinesFor(ids.dean);
      expect(dean.desk.label).toBe("School Board Harmonisation");

      const programme = await deadlinesFor(ids.hod, `?submissionId=${submissionId}`);
      expect(programme.programme).toMatchObject({ label: "Departmental Drafting", headline: "59 days left" });
    } finally {
      vi.useRealTimers();
    }

    // An admin's two-step check runs on the real clock, so the list is read today.
    const admin = await deadlinesFor(ids.admin);
    expect(admin.phases).toHaveLength(10);
    expect(admin.phases[0]).toMatchObject({ name: "Departmental Drafting", due: "Thursday, March 11, 2027" });
    expect(admin.programmes).toBeUndefined();
  });
});

// D2: the roster import writes people with their units, updates someone
// already there, keeps a coordinator's programmes to the roster's, and logs
// each person.
describe("roster import (D2)", () => {
  const emails = ["roster.head@babcock.edu.ng", "roster.coordinator@babcock.edu.ng"];

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
  });

  const platformNow = async () => {
    const [schools, departments, programmes, users, lookups] = await Promise.all([
      prisma.school.findMany({ select: { id: true, code: true, name: true } }),
      prisma.department.findMany({ select: { id: true, code: true, name: true, schoolId: true } }),
      prisma.programme.findMany({ select: { id: true, code: true, name: true, departmentId: true } }),
      prisma.user.findMany({
        select: {
          id: true, email: true, firstName: true, lastName: true, role: true, isActive: true,
          title: true, whatsapp: true, isActing: true, schoolId: true, departmentId: true,
          programmeAssignments: { select: { programmeId: true } },
        },
      }),
      loadCodeLookups(prisma),
    ]);
    return {
      schools,
      departments,
      programmes,
      users: users.map(({ programmeAssignments, ...user }) => ({
        ...user,
        programmeIds: programmeAssignments.map((item) => item.programmeId),
      })),
      lookups,
    };
  };

  it("imports, then updates, and changes nothing the second time", async () => {
    const department = await prisma.department.findUniqueOrThrow({ where: { id: ids.departmentA } });
    const programme = await prisma.programme.findUniqueOrThrow({ where: { id: ids.programmeA } });
    const rows: RosterRow[] = [
      { sheet: "Heads of Department", rowNumber: 2, unitCode: department.code, title: "Dr.", fullName: "Roster Head", email: emails[0], acting: "Yes", whatsapp: "0803 000 0000" },
      { sheet: "Programme coordinators", rowNumber: 2, unitCode: programme.code, title: "Dr.", fullName: "Roster Coordinator", email: emails[1], acting: "", whatsapp: "" },
    ];

    const first = planRoster(rows, await platformNow());
    expect(first.problems).toEqual([]);
    expect(await prisma.$transaction((tx) => applyRoster(tx, first, ids.super))).toEqual({ created: 2, updated: 0 });
    const head = await prisma.user.findUniqueOrThrow({ where: { email: emails[0] } });
    expect(head).toMatchObject({
      role: "HOD",
      departmentId: ids.departmentA,
      schoolId: department.schoolId,
      isActing: true,
      whatsapp: "+2348030000000",
      title: "Dr.",
    });
    const coordinator = await prisma.user.findUniqueOrThrow({
      where: { email: emails[1] },
      include: { programmeAssignments: true },
    });
    expect(coordinator.programmeAssignments.map((item) => item.programmeId)).toEqual([ids.programmeA]);
    expect(await prisma.activityLog.count({ where: { action: "USER_CREATED_FROM_ROSTER", entityId: head.id } })).toBe(1);

    // The roster changes the head's acting status: an update, nothing else.
    const second = planRoster([{ ...rows[0], acting: "No" }, rows[1]], await platformNow());
    expect(second.people.map((person) => person.action)).toEqual(["update", "unchanged"]);
    await prisma.$transaction((tx) => applyRoster(tx, second, ids.super));
    expect((await prisma.user.findUniqueOrThrow({ where: { email: emails[0] } })).isActing).toBe(false);

    const third = planRoster([{ ...rows[0], acting: "No" }, rows[1]], await platformNow());
    expect(third.people.every((person) => person.action === "unchanged")).toBe(true);
  });

  it("refuses to change a Super Administrator from the roster", async () => {
    const superAdmin = await prisma.user.findUniqueOrThrow({ where: { id: ids.super } });
    const department = await prisma.department.findUniqueOrThrow({ where: { id: ids.departmentA } });
    const plan = planRoster(
      [{ sheet: "Heads of Department", rowNumber: 9, unitCode: department.code, title: "", fullName: "Some One", email: superAdmin.email, acting: "", whatsapp: "" }],
      await platformNow(),
    );
    // A Super Admin's address may not be a babcock.edu.ng one in the tests;
    // either way the row is refused and nothing changes.
    expect(plan.people).toEqual([]);
    expect(plan.problems.length).toBeGreaterThan(0);
  });
});

// D3: invitations to Heads, coordinators and Deans, with their school's DAP
// officer as the help contact, and sign-in tracking.
describe("invitations and sign-in tracking (D3)", () => {
  const people = {
    head: { id: "d3-head", email: "d3.head@babcock.edu.ng", role: "HOD" as const },
    officer: { id: "d3-officer", email: "d3.officer@babcock.edu.ng", role: "ADMIN" as const },
    gone: { id: "d3-gone", email: "d3.gone@babcock.edu.ng", role: "HOD" as const },
  };

  beforeAll(async () => {
    const department = await prisma.department.findUniqueOrThrow({ where: { id: ids.departmentA } });
    await prisma.user.create({
      data: { ...people.head, firstName: "Ngozi", lastName: "Eze", title: "Dr.", departmentId: department.id, schoolId: department.schoolId },
    });
    await prisma.user.create({
      data: { ...people.officer, firstName: "Officer", lastName: "One", title: "Mrs.", whatsapp: "+2348030000000", schoolId: department.schoolId },
    });
    await prisma.user.create({
      data: { ...people.gone, firstName: "Gone", lastName: "Away", departmentId: department.id, isActive: false },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: Object.values(people).map((person) => person.id) } } });
  });

  const withEmail = async <T,>(run: (sent: { to: string[]; subject: string; text: string; from: string; reply_to?: string[] }[]) => Promise<T>) => {
    const sent: { to: string[]; subject: string; text: string; from: string; reply_to?: string[] }[] = [];
    const previous = { key: process.env.RESEND_API_KEY, replyTo: process.env.INVITATION_REPLY_TO };
    process.env.RESEND_API_KEY = "test-key";
    process.env.INVITATION_REPLY_TO = "deputy.director@babcock.edu.ng";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 200 });
    });
    try {
      return await run(sent);
    } finally {
      fetchSpy.mockRestore();
      if (previous.key === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = previous.key;
      if (previous.replyTo === undefined) delete process.env.INVITATION_REPLY_TO;
      else process.env.INVITATION_REPLY_TO = previous.replyTo;
    }
  };

  it("sends one person's invitation with their school's DAP officer, and records it", async () => {
    await withEmail(async (sent) => {
      expect(await sendInvitation(people.head.id)).toMatchObject({ sent: true });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        to: [people.head.email],
        subject: "Your Academic Bulletin desk is ready",
        from: "Directorate of Academic Planning, Babcock University <notifications@academicplanning.app>",
        reply_to: ["deputy.director@babcock.edu.ng"],
      });
      expect(sent[0].text).toContain("Dear Dr. Eze,");
      expect(sent[0].text).toContain("Help: Mrs. Officer One, d3.officer@babcock.edu.ng, WhatsApp +2348030000000");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: people.head.id } })).invitedAt).not.toBeNull();

      // Admins and deactivated people get none.
      expect(await sendInvitation(people.officer.id)).toMatchObject({ sent: false });
      expect(await sendInvitation(people.gone.id)).toMatchObject({ sent: false });
      expect(sent).toHaveLength(1);
    });
  });

  it("waits for 8:00 am WAT on January 11 (re-planned from December 17, first November 26) before sending the rest", async () => {
    await withEmail(async (sent) => {
      expect(await sendDueInvitations(new Date("2027-01-11T07:59:00+01:00"))).toEqual({ due: false, held: false, results: [] });
      expect(sent).toHaveLength(0);
      const later = await sendDueInvitations(new Date("2027-01-11T08:00:00+01:00"));
      expect(later.due).toBe(true);
      // The head was invited already; nobody is sent a second one this way.
      expect(later.results.map((result) => result.email)).not.toContain(people.head.email);
    });
  });

  it("records the first sign-in once, and keeps it", async () => {
    const hd = "babcock.edu.ng";
    expect(await allowGoogleSignIn({ email: people.head.email, email_verified: true, hd })).toBe(true);
    const first = (await prisma.user.findUniqueOrThrow({ where: { id: people.head.id } })).firstSignInAt;
    expect(first).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await allowGoogleSignIn({ email: people.head.email, email_verified: true, hd })).toBe(true);
    const again = await prisma.user.findUniqueOrThrow({ where: { id: people.head.id } });
    expect(again.firstSignInAt).toEqual(first);
    expect(again.lastActiveAt!.getTime()).toBeGreaterThanOrEqual(first!.getTime());
  });
});

// D11 (DEC18): codes for everyone, "Remember this device for 30 days", and
// resets by DAP officers for Heads, coordinators and Deans.
describe("remembered devices and resets (D11)", () => {
  const head = { id: "d11-head", email: "d11.head@babcock.edu.ng" };
  const admin = { id: "d11-admin", email: "d11.admin@babcock.edu.ng" };

  beforeAll(async () => {
    const enabled = { mfaEnabledAt: new Date(), mfaSecret: "test-secret" };
    await prisma.user.create({ data: { ...head, firstName: "Remember", lastName: "Me", role: "HOD", ...enabled } });
    await prisma.user.create({ data: { ...admin, firstName: "Other", lastName: "Admin", role: "ADMIN", ...enabled } });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: [head.id, admin.id] } } });
  });

  it("sets a 30-day cookie when asked, and keeps only a hash of it", async () => {
    const response = await withRememberedDevice(
      NextResponse.json({ ok: true }),
      true,
      head.id,
      new Request("http://localhost/api/mfa/verify", { headers: { "user-agent": "Test browser" } }),
    );
    const cookie = response.cookies.get(TRUSTED_DEVICE_COOKIE);
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie?.httpOnly).toBe(true);
    const days = (new Date(cookie!.expires!).getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    const stored = await prisma.mfaTrustedDevice.findMany({ where: { userId: head.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).not.toContain(cookie!.value);
    expect(stored[0].userAgent).toBe("Test browser");

    const notAsked = await withRememberedDevice(NextResponse.json({}), false, head.id, new Request("http://localhost/"));
    expect(notAsked.cookies.get(TRUSTED_DEVICE_COOKIE)).toBeUndefined();
  });

  it("lets a remembered browser through a new sign-in, and nobody else", async () => {
    const token = await rememberDevice(prisma, head.id, null);
    expect(await passWithRememberedDevice({ userId: head.id, sessionId: "d11-session-1", cookieValue: token })).toBe(true);
    expect(await prisma.mfaVerification.findUniqueOrThrow({ where: { sessionId: "d11-session-1" } })).toMatchObject({
      userId: head.id,
      method: "TRUSTED_DEVICE",
    });
    // Someone else's cookie, a wrong one, none, or one past 30 days: a code is asked for.
    expect(await passWithRememberedDevice({ userId: admin.id, sessionId: "d11-session-2", cookieValue: token })).toBe(false);
    expect(await passWithRememberedDevice({ userId: head.id, sessionId: "d11-session-3", cookieValue: "not-a-token" })).toBe(false);
    expect(await passWithRememberedDevice({ userId: head.id, sessionId: "d11-session-4", cookieValue: undefined })).toBe(false);
    expect(
      await passWithRememberedDevice({
        userId: head.id,
        sessionId: "d11-session-5",
        cookieValue: token,
        now: new Date(Date.now() + 31 * 86_400_000),
      }),
    ).toBe(false);
  });

  it("forgets every remembered device when the authenticator is reset", async () => {
    expect(await prisma.mfaTrustedDevice.count({ where: { userId: head.id } })).toBeGreaterThan(0);
    const target = await prisma.user.findUniqueOrThrow({ where: { id: head.id } });
    await prisma.$transaction((tx) => resetTwoStepVerification(tx, target, { actorId: ids.super, via: "users_page" }));
    expect(await prisma.mfaTrustedDevice.count({ where: { userId: head.id } })).toBe(0);
    await prisma.user.update({ where: { id: head.id }, data: { mfaEnabledAt: new Date(), mfaSecret: "test-secret" } });
  });

  it("lets a DAP officer reset anyone's authenticator but an administrator's", async () => {
    const reset = (id: string, email: string) =>
      resetTwoStep(
        new NextRequest(`http://localhost/api/users/${id}/mfa`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: email }),
        }),
        { params: Promise.resolve({ id }) },
      );
    // Since December 29, 2026, so a lost phone doesn't wait for one person.
    const otherAdmin = await prisma.user.findUniqueOrThrow({ where: { id: ids.super } });
    authState.userId = ids.hod;
    expect((await reset(head.id, head.email)).status).toBe(403);
    authState.userId = ids.admin;
    expect((await reset(admin.id, admin.email)).status).toBe(403);
    expect((await reset(otherAdmin.id, otherAdmin.email)).status).toBe(403);
    expect((await reset(head.id, "someone.else@babcock.edu.ng")).status).toBe(400);
    expect((await reset(head.id, head.email)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: head.id } })).mfaEnabledAt).toBeNull();
  });
});

describe("archiving the test cycle (A2)", () => {
  const cycleId = "a2-test-cycle";
  const draftId = "a2-test-draft";
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const post = (url: string, body?: object) =>
    new Request(`http://localhost${url}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
    });
  const visibleIds = async () => {
    const response = await listSubmissions(new NextRequest("http://localhost/api/submissions"));
    expect(response.status).toBe(200);
    return ((await response.json()) as { id: string }[]).map((draft) => draft.id);
  };
  const dashboardTotal = async () =>
    (await (await getDashboardStats(new Request("http://localhost/api/dashboard/stats"))).json()).submissions
      .total as number;

  beforeAll(async () => {
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "2026/2027 Bulletin Review Cycle (A2 test)", createdById: ids.super, isActive: false },
    });
    await prisma.submission.create({
      data: { id: draftId, title: "A2 draft", programmeId: ids.programmeA, createdById: ids.hod, cycleId, status: "DRAFT" },
    });
    await prisma.comment.create({
      data: { submissionId: draftId, authorId: ids.admin, content: "Test comment", phase: 1 },
    });
    await recordActivity({
      actorId: ids.hod,
      action: "SUBMISSION_UPDATED",
      entityType: "SUBMISSION",
      entityId: draftId,
      description: "A2 draft edited during testing.",
    });
  });

  afterAll(async () => {
    await prisma.comment.deleteMany({ where: { submissionId: draftId } });
    await prisma.submission.deleteMany({ where: { id: draftId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  it("needs ARCHIVE typed, then closes the cycle, tags it TEST and hides its drafts everywhere", async () => {
    authState.userId = ids.super;
    expect(await visibleIds()).toContain(draftId);
    const before = await dashboardTotal();

    const summary = await readCycleArchive(new Request(`http://localhost/api/cycles/${cycleId}/archive`), params(cycleId));
    expect(await summary.json()).toMatchObject({ drafts: 1, comments: 1, logEntries: 1 });

    const unconfirmed = await archiveCycleRoute(post(`/api/cycles/${cycleId}/archive`, { isTest: true }), params(cycleId));
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.json()).toMatchObject({ code: "CONFIRMATION_REQUIRED" });

    const archived = await archiveCycleRoute(
      post(`/api/cycles/${cycleId}/archive`, { confirm: " archive ", isTest: true }),
      params(cycleId),
    );
    expect(archived.status).toBe(200);
    const cycle = await prisma.reviewCycle.findUniqueOrThrow({ where: { id: cycleId } });
    expect(cycle).toMatchObject({ isActive: false, isTest: true, archivedById: ids.super });
    expect(cycle.archivedAt).not.toBeNull();
    expect(cycle.closedAt).not.toBeNull();
    // Nothing was deleted.
    expect(await prisma.comment.count({ where: { submissionId: draftId } })).toBe(1);

    // Dashboards, lists and the cycle list leave it out.
    expect(await visibleIds()).not.toContain(draftId);
    expect(await dashboardTotal()).toBe(before - 1);
    const cycles = (await (await listCycles(new Request("http://localhost/api/cycles"))).json()) as { id: string }[];
    expect(cycles.map((item) => item.id)).not.toContain(cycleId);
    const onlyArchived = (await (
      await listCycles(new Request("http://localhost/api/cycles?archived=only"))
    ).json()) as { id: string; isTest: boolean; archivedBy: { firstName: string } | null }[];
    expect(onlyArchived).toHaveLength(1);
    expect(onlyArchived[0]).toMatchObject({ id: cycleId, isTest: true });
    expect(onlyArchived[0].archivedBy).not.toBeNull();

    // Academic Planning can still open the cycle's drafts on purpose.
    const fromArchive = await listSubmissions(new NextRequest(`http://localhost/api/submissions?cycleId=${cycleId}`));
    expect(((await fromArchive.json()) as { id: string }[]).map((draft) => draft.id)).toEqual([draftId]);

    // A4: the archived cycle's entries, the archiving included, stay out of
    // the current cycle's log and show under that cycle and All cycles.
    const log = await (await listActivities(new NextRequest("http://localhost/api/activity-log?pageSize=100"))).json();
    const descriptions = (log.items as { description: string; action: string }[]).map((item) => item.description);
    expect(descriptions).not.toContain("A2 draft edited during testing.");
    expect(log.items.some((item: { action: string }) => item.action === "REVIEW_CYCLE_ARCHIVED")).toBe(false);
    const ofCycle = await (
      await listActivities(new NextRequest(`http://localhost/api/activity-log?pageSize=100&cycle=${cycleId}`))
    ).json();
    expect(ofCycle.cycle).toMatchObject({ mode: "cycle", id: cycleId });
    expect((ofCycle.items as { description: string }[]).map((item) => item.description)).toContain("A2 draft edited during testing.");
    expect(ofCycle.items.some((item: { action: string }) => item.action === "REVIEW_CYCLE_ARCHIVED")).toBe(true);
    const everything = await (
      await listActivities(new NextRequest("http://localhost/api/activity-log?pageSize=100&archived=include"))
    ).json();
    expect(everything.cycle).toMatchObject({ mode: "all" });
    expect((everything.items as { description: string }[]).map((item) => item.description)).toContain(
      "A2 draft edited during testing.",
    );
  });

  it("keeps the drafts read-only, and hidden from Heads and Deans", async () => {
    // A Head of Department of that department no longer sees it.
    authState.userId = ids.hod;
    expect(await visibleIds()).not.toContain(draftId);
    const asHead = await listSubmissions(new NextRequest(`http://localhost/api/submissions?cycleId=${cycleId}`));
    expect(await asHead.json()).toEqual([]);
    const opened = await getSubmission(new NextRequest(`http://localhost/api/submissions/${draftId}`), params(draftId));
    expect(opened.status).toBe(403);

    // Academic Planning reads it, with no actions.
    authState.userId = ids.super;
    const read = await getSubmission(new NextRequest(`http://localhost/api/submissions/${draftId}`), params(draftId));
    expect(read.status).toBe(200);
    const body = await read.json();
    expect(body.cycle).toMatchObject({ isTest: true });
    expect(body.workflow).toMatchObject({ actions: [], canEdit: false });

    // Every change is refused, even by a Super Administrator.
    const comment = await createComment(
      new NextRequest(`http://localhost/api/submissions/${draftId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "Late comment", type: "SUGGESTION" }),
      }),
      params(draftId),
    );
    expect(comment.status).toBe(409);
    expect(await comment.json()).toMatchObject({ code: "CYCLE_ARCHIVED" });
    const step = await transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${draftId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SUBMIT", ...overrideFor(ids.super) }),
      }),
      params(draftId),
    );
    expect(step.status).toBe(409);
    const course = await createCourseRow(
      new Request("http://localhost/api/courses", {
        method: "POST",
        body: JSON.stringify({ submissionId: draftId, code: "GXZ 301", title: "Archived row", units: 3, semester: 1, level: 300 }),
      }),
    );
    expect(course.status).toBe(409);
    const reopen = await updateCycle(
      new Request(`http://localhost/api/cycles/${cycleId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: true }),
      }),
      params(cycleId),
    );
    expect(reopen.status).toBe(409);
    expect(await reopen.json()).toMatchObject({ code: "CYCLE_ARCHIVED" });
    const twice = await archiveCycleRoute(post(`/api/cycles/${cycleId}/archive`, { confirm: "ARCHIVE" }), params(cycleId));
    expect(twice.status).toBe(409);
  });

  it("restores the cycle whole, closed and still tagged TEST", async () => {
    authState.userId = ids.hod;
    const refused = await restoreCycleRoute(post(`/api/cycles/${cycleId}/restore`), params(cycleId));
    expect(refused.status).toBe(403);

    authState.userId = ids.super;
    const restored = await restoreCycleRoute(post(`/api/cycles/${cycleId}/restore`), params(cycleId));
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ summary: { drafts: 1, comments: 1 } });
    const cycle = await prisma.reviewCycle.findUniqueOrThrow({ where: { id: cycleId } });
    expect(cycle).toMatchObject({ archivedAt: null, isActive: false, isTest: true });
    expect(await visibleIds()).toContain(draftId);

    authState.userId = ids.hod;
    expect(await visibleIds()).toContain(draftId);

    authState.userId = ids.super;
    const again = await restoreCycleRoute(post(`/api/cycles/${cycleId}/restore`), params(cycleId));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "NOT_ARCHIVED" });
  });
});

describe("opening the real cycle (A3)", () => {
  it("creates it active, closes the other cycle, and makes one draft per visible programme, once", async () => {
    const name = "2027-2031 Bulletin Development Cycle (A3 test)";
    const wasActive = await prisma.reviewCycle.findMany({ where: { isActive: true }, select: { id: true, closedAt: true } });
    await prisma.programme.create({
      data: { id: "a3-hidden", name: "Hidden programme", code: "TSA-HID-HID", departmentId: ids.departmentA, isHidden: true },
    });
    try {
      const visible = await prisma.programme.count({ where: { isHidden: false } });
      const plan = await planOpenCycle(prisma, name);
      expect(plan.cycle).toBeNull();
      expect(plan.hidden.map((programme) => programme.code)).toContain("TSA-HID-HID");
      expect(plan.drafts.map((draft) => draft.programmeId)).not.toContain("a3-hidden");
      expect(plan.drafts).toHaveLength(visible);

      const result = await openCycle(prisma, { name, actorId: ids.super });
      expect(result).toMatchObject({ createdCycle: true, draftsCreated: visible, closed: wasActive.length });
      expect(await prisma.reviewCycle.findMany({ where: { isActive: true }, select: { id: true } })).toEqual([
        { id: result.cycleId },
      ]);
      expect(await prisma.submission.count({ where: { cycleId: result.cycleId, status: "DRAFT", currentPhase: 1 } })).toBe(visible);

      // Running it again creates nothing twice.
      expect(await openCycle(prisma, { name, actorId: ids.super })).toMatchObject({
        createdCycle: false,
        draftsCreated: 0,
        closed: 0,
      });
    } finally {
      const cycle = await prisma.reviewCycle.findFirst({ where: { name } });
      if (cycle) {
        await prisma.submission.deleteMany({ where: { cycleId: cycle.id } });
        await prisma.activityLog.deleteMany({ where: { entityId: cycle.id } });
        await prisma.reviewCycle.delete({ where: { id: cycle.id } });
      }
      await prisma.programme.delete({ where: { id: "a3-hidden" } });
      for (const cycle of wasActive) {
        await prisma.reviewCycle.update({ where: { id: cycle.id }, data: { isActive: true, closedAt: cycle.closedAt } });
      }
    }
  });
});

describe("the Academic Policy library (H9)", () => {
  const upload = (body: object) =>
    uploadPolicyRoute(
      new Request("http://localhost/api/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const read = (query = "") => readPolicyRoute(new Request(`http://localhost/api/policy${query}`));

  afterAll(async () => {
    await prisma.policyVersion.deleteMany({});
  });

  it("shows everyone the bundled policy; only Academic Planning uploads a new one, and earlier ones stay readable", async () => {
    authState.userId = ids.hod;
    const first = await read();
    expect(first.status).toBe(200);
    const policy = await first.json();
    expect(policy.version).toMatchObject({ id: BUILT_IN_POLICY_ID, builtIn: true, isCurrent: true, label: "Updated September 8, 2025" });
    expect(policy.version.note).toMatch(/under review/);
    expect(policy.sections.find((section: { id: string }) => section.id === "academic-load")).toMatchObject({ title: "Academic Load" });

    const content = readFileSync(join(process.cwd(), "data/policy/academic-policy-2025-09-08.md"), "utf8").replace(
      "minimum of 16 credits",
      "minimum of 15 credits",
    );
    expect((await upload({ label: "Updated January 15, 2027", content })).status).toBe(403);

    authState.userId = ids.super;
    const bad = await upload({ label: "Updated January 15, 2027", content: "# Only a title" });
    expect(bad.status).toBe(400);
    const added = await upload({ label: "Updated January 15, 2027", content, sourceName: "policy-2027.md" });
    expect(added.status).toBe(201);

    authState.userId = ids.hod;
    const current = await (await read()).json();
    expect(current.version).toMatchObject({ label: "Updated January 15, 2027", isCurrent: true, builtIn: false });
    expect(current.versions).toHaveLength(2);
    expect(JSON.stringify(current.sections)).toContain("minimum of 15 credits");
    const earlier = await (await read(`?version=${BUILT_IN_POLICY_ID}`)).json();
    expect(earlier.version).toMatchObject({ builtIn: true, isCurrent: false });
    expect(JSON.stringify(earlier.sections)).toContain("minimum of 16 credits");
    expect((await read("?version=nope")).status).toBe(404);
  });
});

describe("the quick start's help details (H1)", () => {
  afterAll(async () => {
    await prisma.mfaVerification.deleteMany({ where: { userId: "h1-officer" } });
    await prisma.user.deleteMany({ where: { id: "h1-officer" } });
  });

  it("names the DAP officer for the person's own programmes only", async () => {
    await prisma.user.create({
      data: {
        id: "h1-officer",
        email: "h1-officer@babcock.edu.ng",
        firstName: "Ada",
        lastName: "Officer",
        title: "Mrs.",
        whatsapp: "+2348030000001",
        role: "ADMIN",
        schoolId: ids.schoolA,
      },
    });
    authState.userId = ids.hod;
    const forHead = await (await readHelpDetails()).json();
    // With no officer named for the programme (D1), the school's.
    expect(forHead.officer).toMatchObject({ name: "Mrs. Ada Officer", email: "h1-officer@babcock.edu.ng", whatsapp: "+2348030000001" });

    // A Head whose department is in another school doesn't get this officer.
    await prisma.user.update({ where: { id: ids.hod }, data: { schoolId: ids.schoolB, departmentId: ids.departmentB } });
    try {
      expect((await (await readHelpDetails()).json()).officer).toBeNull();
    } finally {
      await prisma.user.update({ where: { id: ids.hod }, data: { schoolId: ids.schoolA, departmentId: ids.departmentA } });
    }
  });
});

describe("what is waiting on each desk (T1)", () => {
  const cycleId = "t1-cycle";
  type Waiting = { kind: string; programme: string; text: string; href: string; waited: string | null };
  const waiting = async (userId: string) => {
    authState.userId = userId;
    const response = await readWaitingWork();
    expect(response.status).toBe(200);
    return ((await response.json()) as { items: Waiting[] }).items;
  };

  beforeAll(async () => {
    const day = 24 * 60 * 60 * 1000;
    await prisma.reviewCycle.create({
      data: { id: cycleId, name: "T1 cycle", createdById: ids.super, isActive: true, startedAt: new Date(Date.now() + day) },
    });
    await prisma.programme.createMany({
      data: [
        { id: "t1-prog-review", name: "T1 Review Programme", code: "TSA-T1-REV", departmentId: ids.departmentA },
        { id: "t1-prog-vetting", name: "T1 Vetting Programme", code: "TSA-T1-VET", departmentId: ids.departmentA },
      ],
    });
    await prisma.submission.createMany({
      data: [
        { id: "t1-draft", title: "T1 Draft", programmeId: ids.programmeA, createdById: ids.hod, cycleId, status: "CORRECTIONS_REQUIRED", currentPhase: 1, createdAt: new Date(Date.now() - 5 * day) },
        { id: "t1-other", title: "T1 Other", programmeId: ids.programmeB, createdById: ids.super, cycleId, status: "IN_REVIEW", currentPhase: 2 },
        { id: "t1-review", title: "T1 Review", programmeId: "t1-prog-review", createdById: ids.hod, cycleId, status: "IN_REVIEW", currentPhase: 2 },
        { id: "t1-vetting", title: "T1 Vetting", programmeId: "t1-prog-vetting", createdById: ids.hod, cycleId, status: "IN_REVIEW", currentPhase: 3 },
      ],
    });
    await prisma.phaseTransition.createMany({
      data: [
        { submissionId: "t1-draft", fromPhase: 2, toPhase: 1, action: "REQUEST_REVISION", remarks: "Add the employability list.", performedById: ids.dean, transitionedAt: new Date(Date.now() - 2 * day) },
        { submissionId: "t1-review", fromPhase: 1, toPhase: 2, action: "SUBMIT", performedById: ids.hod, transitionedAt: new Date(Date.now() - 3 * day) },
      ],
    });
    await prisma.comment.create({ data: { submissionId: "t1-draft", authorId: ids.dean, content: "Check the staff list.", phase: 2 } });
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { cycleId } });
    await prisma.programme.deleteMany({ where: { id: { in: ["t1-prog-review", "t1-prog-vetting"] } } });
    await prisma.reviewCycle.delete({ where: { id: cycleId } });
  });

  it("gives a Head the revision first, then comments, then unfinished sections, each opening the right screen", async () => {
    const items = await waiting(ids.hod);
    expect(items.map((item) => item.kind)).toEqual(["REVISION_REQUESTED", "OPEN_COMMENTS", "SECTIONS_TO_FINISH"]);
    expect(items[0]).toMatchObject({ text: "Revision requested: Add the employability list.", href: "/submissions/t1-draft", waited: "waiting 2 days" });
    expect(items[1].text).toBe("1 comment to read");
    expect(items[2].text).toMatch(/^[78] of 8 sections to finish: Deans & HODs, /);
    expect(items[2].href).toBe("/submissions/t1-draft?section=deans_hods");
    expect(items[2].waited).toBe("waiting 5 days");
  });

  it("gives a Dean only their own school's programmes waiting for review", async () => {
    const items = await waiting(ids.dean);
    expect(items).toEqual([
      expect.objectContaining({ kind: "WAITING_FOR_REVIEW", programme: "T1 Review Programme", waited: "waiting 3 days" }),
    ]);
  });

  it("gives Academic Planning the vetting queue, and an officer only their own school's", async () => {
    // DAP's other queues (Ask DAP, course requests, the General Education desk) come too.
    const vetting = async (id: string) => (await waiting(id)).filter((item) => item.kind === "VETTING");
    expect((await vetting(ids.admin)).map((item) => item.programme)).toEqual(["T1 Vetting Programme"]);
    await prisma.user.update({ where: { id: ids.admin }, data: { schoolId: ids.schoolB } });
    try {
      expect(await vetting(ids.admin)).toEqual([]);
    } finally {
      await prisma.user.update({ where: { id: ids.admin }, data: { schoolId: null } });
    }
  });
});

describe("the Registry search box (K0)", () => {
  afterAll(async () => {
    await prisma.masterCourse.deleteMany({ where: { id: { in: ["k0-one", "k0-two"] } } });
  });

  it("filters on the server whatever the search is called, and finds a code typed without its space", async () => {
    await prisma.masterCourse.createMany({
      data: [
        { id: "k0-one", code: "KZQ 112", title: "Zebra Search Course", units: 2, level: 100, semester: 1, ownerDeptId: ids.departmentA },
        { id: "k0-two", code: "KZR 113", title: "Another Course", units: 2, level: 100, semester: 2, ownerDeptId: ids.departmentA },
      ],
    });
    authState.userId = ids.admin;
    const codes = async (query: string) => {
      const response = await listMasterCourses(new Request(`http://localhost/api/master-courses?page=1&${query}`));
      expect(response.status).toBe(200);
      return ((await response.json()) as { items: { code: string }[] }).items.map((item) => item.code);
    };
    expect(await codes("q=zebra")).toEqual(["KZQ 112"]);
    expect(await codes("search=zebra")).toEqual(["KZQ 112"]);
    expect(await codes("query=Zebra")).toEqual(["KZQ 112"]);
    expect(await codes("q=kzq112")).toEqual(["KZQ 112"]);
    expect((await codes("q=KZ")).sort()).toEqual(["KZQ 112", "KZR 113"]);
  });
});

describe("recall until the Dean opens it (D5)", () => {
  const cycleId = "d5-cycle";
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const open = (id: string) => getSubmission(new NextRequest(`http://localhost/api/submissions/${id}`), params(id));
  const recall = (id: string) =>
    transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RECALL" }),
      }),
      params(id),
    );

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "D5 cycle", createdById: ids.super } });
    await prisma.programme.create({ data: { id: "d5-prog", name: "D5 Programme", code: "TSA-D5-PRG", departmentId: ids.departmentA } });
    await prisma.submission.createMany({
      data: [
        { id: "d5-early", title: "D5 early", programmeId: ids.programmeA, createdById: ids.hod, cycleId, status: "IN_REVIEW", currentPhase: 2 },
        { id: "d5-late", title: "D5 late", programmeId: "d5-prog", createdById: ids.hod, cycleId, status: "IN_REVIEW", currentPhase: 2 },
      ],
    });
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { cycleId } });
    await prisma.programme.deleteMany({ where: { id: "d5-prog" } });
    await prisma.reviewCycle.delete({ where: { id: cycleId } });
  });

  it("lets the department recall it before the Dean opens it, back to Draft and logged as a recall", async () => {
    authState.userId = ids.hod;
    const seen = await (await open("d5-early")).json();
    expect(seen.openedByDeanAt).toBeNull();
    expect(seen.workflow.actions).toEqual(["RECALL"]);

    const response = await recall("d5-early");
    expect(response.status).toBe(200);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: "d5-early" } })).toMatchObject({
      currentPhase: 1,
      status: "DRAFT",
    });
    const step = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId: "d5-early" }, orderBy: { transitionedAt: "desc" } });
    expect(step).toMatchObject({ action: "RECALL", fromPhase: 2, toPhase: 1, performedById: ids.hod });
    const logged = await prisma.activityLog.findFirstOrThrow({ where: { entityId: "d5-early", action: "SUBMISSION_RECALL" } });
    expect(logged.description).toMatch(/^Recalled .* from the Dean before it was opened/);
  });

  it("refuses a recall once the Dean has opened it, and says why", async () => {
    authState.userId = ids.dean;
    const seen = await (await open("d5-late")).json();
    expect(seen.openedByDeanAt).not.toBeNull();
    const openedAt = (await prisma.submission.findUniqueOrThrow({ where: { id: "d5-late" } })).openedByDeanAt;
    expect(openedAt).not.toBeNull();
    expect(await prisma.activityLog.count({ where: { entityId: "d5-late", action: "SUBMISSION_OPENED_BY_DEAN" } })).toBe(1);
    // Opening it again doesn't move the time.
    await open("d5-late");
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: "d5-late" } })).openedByDeanAt).toEqual(openedAt);

    authState.userId = ids.hod;
    const refused = await recall("d5-late");
    expect(refused.status).toBe(409);
    const body = await refused.json();
    expect(body.code).toBe("OPENED_BY_DEAN");
    expect(body.error).toMatch(/^The Dean opened this programme on .*, so it can no longer be recalled\. .*"Return to Departmental Drafting"/);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: "d5-late" } })).toMatchObject({ currentPhase: 2, status: "IN_REVIEW" });
  });
});

describe("the Activity Log per cycle, in plain names (A4)", () => {
  const realId = "a4-real-cycle";
  const testId = "a4-test-cycle";
  const day = 24 * 60 * 60 * 1000;

  beforeAll(async () => {
    await prisma.reviewCycle.createMany({
      data: [
        { id: testId, name: "A4 test cycle", createdById: ids.super, isActive: false, isTest: true, archivedAt: new Date(), closedAt: new Date() },
        { id: realId, name: "A4 real cycle", createdById: ids.super, isActive: true, startedAt: new Date(Date.now() + 2 * day) },
      ],
    });
    await prisma.programme.create({ data: { id: "a4-prog", name: "A4 Programme of Study", code: "TSA-A4-PRG", departmentId: ids.departmentA } });
    await prisma.submission.createMany({
      data: [
        { id: "a4-real-draft", title: "A4 real", programmeId: "a4-prog", createdById: ids.hod, cycleId: realId },
        { id: "a4-test-draft", title: "A4 test", programmeId: ids.programmeA, createdById: ids.hod, cycleId: testId },
      ],
    });
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { cycleId: { in: [realId, testId] } } });
    await prisma.submission.deleteMany({ where: { id: { in: ["a4-real-draft", "a4-test-draft"] } } });
    await prisma.programme.deleteMany({ where: { id: "a4-prog" } });
    await prisma.reviewCycle.deleteMany({ where: { id: { in: [realId, testId] } } });
  });

  it("puts every new entry in a cycle: its draft's, its cycle's, or the one running", async () => {
    const real = await recordActivity({ actorId: ids.hod, action: "SUBMISSION_UPDATED", entityType: "SUBMISSION", entityId: "a4-real-draft", description: "A4 real draft edited." });
    const test = await recordActivity({ actorId: ids.hod, action: "SUBMISSION_UPDATED", entityType: "SUBMISSION", entityId: "a4-test-draft", description: "A4 test draft edited." });
    const cycle = await recordActivity({ actorId: ids.super, action: "REVIEW_CYCLE_UPDATED", entityType: "REVIEW_CYCLE", entityId: testId, description: "A4 test cycle renamed." });
    const person = await recordActivity({ actorId: ids.admin, action: "USER_UPDATED", entityType: "USER", entityId: ids.hod, description: "A4 person updated." });
    expect([real.cycleId, test.cycleId, cycle.cycleId, person.cycleId]).toEqual([realId, testId, testId, realId]);
  });

  it("opens on the current cycle, never shows the test cycle's events there, and names records instead of IDs", async () => {
    authState.userId = ids.super;
    const read = async (query = "") =>
      (await (await listActivities(new NextRequest(`http://localhost/api/activity-log?pageSize=100${query}`))).json()) as {
        cycle: { mode: string; id: string | null; name: string };
        cycles: { id: string; current: boolean; archived: boolean }[];
        items: { description: string; entityId: string | null; record: { label: string; name: string | null } }[];
      };
    const current = await read();
    expect(current.cycle).toMatchObject({ mode: "current", id: realId, name: "A4 real cycle" });
    const descriptions = current.items.map((item) => item.description);
    expect(descriptions).toEqual(expect.arrayContaining(["A4 real draft edited.", "A4 person updated."]));
    expect(descriptions).not.toContain("A4 test draft edited.");
    expect(descriptions).not.toContain("A4 test cycle renamed.");

    const draftEntry = current.items.find((item) => item.description === "A4 real draft edited.")!;
    expect(draftEntry.record).toEqual({ label: "Programme", name: "A4 Programme of Study" });
    expect(current.items.find((item) => item.description === "A4 person updated.")!.record).toEqual({ label: "Person", name: "Test Hod" });
    expect(JSON.stringify(current.items.map((item) => item.record))).not.toContain("a4-real-draft");

    const testCycle = await read(`&cycle=${testId}`);
    expect(testCycle.items.map((item) => item.description)).toEqual(expect.arrayContaining(["A4 test draft edited.", "A4 test cycle renamed."]));
    expect(current.cycles.find((item) => item.id === testId)).toMatchObject({ archived: true, current: false });
  });
});

describe("the Registry completeness report (B8)", () => {
  it("is for Academic Planning, quick, and downloads as a spreadsheet", async () => {
    authState.userId = ids.hod;
    expect((await readRegistryReport(new Request("http://localhost/api/reports/registry"))).status).toBe(403);

    authState.userId = ids.admin;
    const response = await readRegistryReport(new Request("http://localhost/api/reports/registry"));
    expect(response.status).toBe(200);
    const report = await response.json();
    expect(report.tookMs).toBeLessThan(5000);
    expect(report.programmes.map((programme: { code: string }) => programme.code)).toEqual(
      expect.arrayContaining([(await prisma.programme.findUniqueOrThrow({ where: { id: ids.programmeA } })).code]),
    );

    const sheet = await readRegistryReport(new Request("http://localhost/api/reports/registry?format=xlsx"));
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(sheet.headers.get("Content-Disposition")).toMatch(/^attachment; filename="registry-completeness-\d{4}-\d{2}-\d{2}\.xlsx"$/);
    expect((await sheet.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });
});

describe("deleting several rows, reasons and the Archive (Q7)", () => {
  const cycleId = "q7-cycle";
  const submissionId = "q7-submission";
  const codes = ["QSV 101", "QSV 102", "QSV 103", "QSV 104"];

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "Q7", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "Q7 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    for (const [index, code] of codes.entries()) {
      await prisma.course.create({
        data: {
          id: `q7-row-${index}`,
          submissionId,
          code,
          title: `Several rows ${index + 1}`,
          units: 2,
          semester: 1,
          level: 100,
          ...(index === 0 && {
            description: {
              create: { submissionId, courseContent: "Kept in the Archive", learningOutcomes: ["Restore it"] },
            },
          }),
        },
      });
    }
  });

  afterAll(async () => {
    await prisma.archivedRecord.deleteMany({ where: { entityType: "COURSE_ROW" } });
    await prisma.archivedRecord.deleteMany({ where: { entityId: { startsWith: "q7-" } } });
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    await prisma.staff.deleteMany({ where: { id: { startsWith: "q7-" } } });
  });

  const removeRows = (body: object) =>
    deleteCourseRows(
      new Request("http://localhost/api/courses/bulk", { method: "DELETE", body: JSON.stringify({ submissionId, ...body }) }),
    );
  const left = () => prisma.course.count({ where: { submissionId, code: { in: codes } } });

  it("deletes several rows with one DELETE, archives each one and logs them once", async () => {
    authState.userId = ids.hod;
    const ids3 = ["q7-row-0", "q7-row-1", "q7-row-2"];
    const unconfirmed = await removeRows({ ids: ids3 });
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.json()).toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect((await removeRows({ ids: ids3, confirm: "DELETED" })).status).toBe(400);
    expect(await left()).toBe(4);

    const done = await removeRows({ ids: ids3, confirm: "delete" });
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ deleted: 3 });
    expect(await left()).toBe(1);
    expect(
      await prisma.archivedRecord.count({ where: { entityType: "COURSE_ROW", entityId: { in: ids3 } } }),
    ).toBe(3);
    const logged = await prisma.activityLog.findMany({
      where: { action: "COURSE_DELETED", entityId: submissionId },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0].description).toContain("Deleted 3 course rows from");
    expect(logged[0].metadata).toMatchObject({ count: 3, codes: ["QSV 101", "QSV 102", "QSV 103"] });
  });

  it("brings a row back from the Archive with its description", async () => {
    authState.userId = ids.super;
    const record = await prisma.archivedRecord.findFirstOrThrow({ where: { entityId: "q7-row-0" } });
    expect(record.label).toMatch(/^QSV 101 Several rows 1 \(/);
    const restored = await restoreArchived(
      new NextRequest(`http://localhost/api/archive/${record.id}/restore`, { method: "POST" }),
      { params: Promise.resolve({ id: record.id }) },
    );
    expect(restored.status).toBe(200);
    expect(
      await prisma.course.findUniqueOrThrow({
        where: { id: "q7-row-0" },
        select: { code: true, submissionId: true, description: { select: { courseContent: true, learningOutcomes: true } } },
      }),
    ).toEqual({
      code: "QSV 101",
      submissionId,
      description: { courseContent: "Kept in the Archive", learningOutcomes: ["Restore it"] },
    });

    // A row whose code is back in the draft can't come back twice.
    await prisma.course.create({ data: { submissionId, code: "QSV 102", title: "Taken again", units: 2, semester: 1, level: 100 } });
    const clash = await prisma.archivedRecord.findFirstOrThrow({ where: { entityId: "q7-row-1" } });
    const refused = await restoreArchived(
      new NextRequest(`http://localhost/api/archive/${clash.id}/restore`, { method: "POST" }),
      { params: Promise.resolve({ id: clash.id }) },
    );
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("same code or title");
  });

  it("asks for a reason when someone outside the department deletes its rows", async () => {
    authState.userId = ids.super;
    const noReason = await removeRows({ ids: ["q7-row-3"], confirm: "DELETE" });
    expect(noReason.status).toBe(400);
    expect(await noReason.json()).toMatchObject({ code: "REASON_REQUIRED" });
    expect((await removeRows({ ids: ["q7-row-3"], confirm: "DELETE", reason: "too short" })).status).toBe(400);
    expect(await prisma.course.count({ where: { id: "q7-row-3" } })).toBe(1);

    const done = await removeRows({ ids: ["q7-row-3"], confirm: "DELETE", reason: "Duplicate of QSV 101, agreed with the Head." });
    expect(done.status).toBe(200);
    const entry = await prisma.activityLog.findFirstOrThrow({
      where: { action: "COURSE_DELETED", entityId: submissionId, actorId: ids.super },
    });
    expect(entry.description).toContain("Reason: Duplicate of QSV 101, agreed with the Head.");
    expect(entry.metadata).toMatchObject({ reason: "Duplicate of QSV 101, agreed with the Head." });

    // The same rule for staff: an administrator deleting a department's staff.
    await prisma.staff.create({
      data: {
        id: "q7-staff",
        departmentId: ids.departmentA,
        title: "DR",
        gender: "FEMALE",
        surname: "okafor",
        firstName: "ada",
        highestQualification: "PHD",
        academicRank: "LECTURER_I",
        type: "ACADEMIC",
      },
    });
    const removeStaff = (body: object) =>
      deleteStaff(
        new NextRequest("http://localhost/api/staff/q7-staff", { method: "DELETE", body: JSON.stringify(body) }),
        { params: Promise.resolve({ id: "q7-staff" }) },
      );
    authState.userId = ids.admin;
    expect((await removeStaff({ confirm: "DELETE" })).status).toBe(400);
    expect((await removeStaff({ confirm: "DELETE", reason: "Left the university in October." })).status).toBe(200);
  });

  it("lets only a Super Administrator remove a record from the Archive for good, with DELETE", async () => {
    const record = await prisma.archivedRecord.findFirstOrThrow({ where: { entityId: "q7-row-2" } });
    const remove = (confirm?: string) =>
      removeArchived(
        new Request(`http://localhost/api/archive/${record.id}`, {
          method: "DELETE",
          ...(confirm !== undefined && { body: JSON.stringify({ confirm }) }),
        }),
        { params: Promise.resolve({ id: record.id }) },
      );

    authState.userId = ids.admin;
    expect((await remove("DELETE")).status).toBe(403);
    authState.userId = ids.hod;
    expect((await remove("DELETE")).status).toBe(403);
    authState.userId = ids.super;
    expect((await remove()).status).toBe(400);
    expect((await remove("delet")).status).toBe(400);
    expect(await prisma.archivedRecord.count({ where: { id: record.id } })).toBe(1);

    expect((await remove(" Delete ")).status).toBe(200);
    expect(await prisma.archivedRecord.count({ where: { id: record.id } })).toBe(0);
    const entry = await prisma.activityLog.findFirstOrThrow({ where: { action: "ARCHIVE_RECORD_REMOVED", entityId: "q7-row-2" } });
    expect(entry.description).toContain("from the Archive for good");
    expect((await remove("DELETE")).status).toBe(404);
  });
});

describe("Babcock courses first in the picker (B5)", () => {
  beforeAll(async () => {
    await prisma.masterCourse.createMany({
      data: [
        { id: "b5-linked", code: "ZBF 101", title: "Offered by link", units: 2, level: 100, semester: 1, ownership: "INSTITUTIONAL" },
        { id: "b5-babcock", code: "BU-ZBF 102", title: "Offered by code", units: 2, level: 100, semester: 1, ownership: "INSTITUTIONAL" },
        { id: "b5-national", code: "ZBF 103", title: "National curriculum only", units: 2, level: 100, semester: 1, ownership: "INSTITUTIONAL" },
      ],
    });
    await prisma.programmeCourse.create({ data: { programmeId: ids.programmeA, courseId: "b5-linked" } });
  });

  afterAll(async () => {
    await prisma.masterCourse.deleteMany({ where: { id: { startsWith: "b5-" } } });
  });

  const list = async (offered: string) => {
    authState.userId = ids.hod;
    const response = await listMasterCourses(
      new Request(`http://localhost/api/master-courses?page=1&q=ZBF&offered=${offered}`),
    );
    expect(response.status).toBe(200);
    return ((await response.json()) as { items: { code: string; offered: boolean }[] }).items;
  };

  it("shows a Head only the courses Babcock offers, unless they include the national curriculum", async () => {
    expect((await list("only")).map((course) => course.code)).toEqual(["BU-ZBF 102", "ZBF 101"]);
    const all = await list("first");
    expect(all.map((course) => course.code)).toEqual(["ZBF 101", "BU-ZBF 102", "ZBF 103"]);
    expect(all.map((course) => course.offered)).toEqual([true, true, false]);
  });

  it("offers a course with the draft's own programme values (B14)", async () => {
    await prisma.reviewCycle.create({ data: { id: "b14-cycle", name: "B14", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: "b14-draft", title: "B14 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId: "b14-cycle" },
    });
    await prisma.programmeCourse.update({
      where: { programmeId_courseId: { programmeId: ids.programmeA, courseId: "b5-linked" } },
      data: { unitsOverride: 3, levelOverride: 200 },
    });
    try {
      authState.userId = ids.hod;
      const read = async (query: string) => {
        const response = await listMasterCourses(new Request(`http://localhost/api/master-courses?page=1&q=ZBF 101${query}`));
        return ((await response.json()) as { items: { units: number; level: number; programmeValues?: boolean }[] }).items[0];
      };
      expect(await read("&submissionId=b14-draft")).toMatchObject({ units: 3, level: 200, programmeValues: true });
      const plain = await read("");
      expect(plain).toMatchObject({ units: 2, level: 100 });
      expect(plain.programmeValues).toBeUndefined();
    } finally {
      await prisma.submission.deleteMany({ where: { id: "b14-draft" } });
      await prisma.reviewCycle.deleteMany({ where: { id: "b14-cycle" } });
    }
  });
});

describe("Heads of Department confirm their course list (B10)", () => {
  const cycleId = "b10-cycle";
  const submissionId = "b10-submission";
  const context = { params: Promise.resolve({ id: submissionId }) };

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "B10", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "B10 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    await prisma.course.create({ data: { submissionId, code: "BTC 101", title: "Confirm me", units: 2, semester: 1, level: 100 } });
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const read = async () => {
    const response = await readCourseList(new Request(`http://localhost/api/submissions/${submissionId}/course-list`), context);
    expect(response.status).toBe(200);
    return response.json();
  };

  it("lets only the department's Head confirm, and shows who and when", async () => {
    authState.userId = ids.coordinator;
    expect((await confirmCourseListRoute(new Request("http://localhost", { method: "POST" }), context)).status).toBe(403);
    authState.userId = ids.dean;
    expect((await confirmCourseListRoute(new Request("http://localhost", { method: "POST" }), context)).status).toBe(403);

    authState.userId = ids.hod;
    expect((await read()).confirmation).toBeNull();
    const confirmed = await confirmCourseListRoute(new Request("http://localhost", { method: "POST" }), context);
    expect(confirmed.status).toBe(200);
    const state = await confirmed.json();
    expect(state.confirmation).toMatchObject({ confirmedBy: "Test Hod", courseCount: 1, changedSince: false });
    expect(await prisma.activityLog.count({ where: { action: "COURSE_LIST_CONFIRMED", entityId: submissionId } })).toBe(1);

    // A change to the list afterwards asks for a new confirmation.
    await prisma.course.updateMany({ where: { submissionId, code: "BTC 101" }, data: { units: 3 } });
    expect((await read()).confirmation.changedSince).toBe(true);
  });

  it("marks the course list section amber until it is confirmed again (G4, G5)", async () => {
    // A finished Course Structure (every level, the General Education block,
    // all in the Registry), changed since the Head confirmed it.
    await prepareDraftForSubmit(submissionId, { course: false });
    await prisma.course.updateMany({ where: { submissionId, code: "BTC 101" }, data: { units: 2 } });
    authState.userId = ids.hod;
    const marks = async () =>
      (await (await readSectionMarks(new Request(`http://localhost/api/submissions/${submissionId}/sections`), context)).json()).marks;
    expect((await marks()).courses).toMatchObject({ state: "check", label: "Needs checking: confirm the list" });
    await confirmCourseListRoute(new Request("http://localhost", { method: "POST" }), context);
    expect((await marks()).courses).toMatchObject({ state: "done" });
    authState.userId = ids.dean;
    expect((await readSectionMarks(new Request("http://localhost"), { params: Promise.resolve({ id: submissionId }) })).status).toBe(200);
  });

  it("sends change requests to DAP's queue, and shows DAP's answer on the draft", async () => {
    const ask = (body: object) =>
      askCourseChange(
        new Request(`http://localhost/api/submissions/${submissionId}/course-list/requests`, { method: "POST", body: JSON.stringify(body) }),
        context,
      );
    authState.userId = ids.hod;
    expect((await ask({ kind: "UNITS", details: "Should be three units." })).status).toBe(400);
    expect((await ask({ kind: "UNITS", courseCode: "BTC 101", details: "short" })).status).toBe(400);
    const sent = await ask({ kind: "UNITS", courseCode: "btc  101", details: "BTC 101 should be 3 units, as in 2023-2027." });
    expect(sent.status).toBe(201);
    const request = await sent.json();
    expect(request).toMatchObject({ kind: "UNITS", courseCode: "BTC 101", status: "OPEN", requestedBy: "Test Hod" });

    // The queue is DAP's.
    expect((await listCourseRequests(new Request("http://localhost/api/course-change-requests"))).status).toBe(403);
    authState.userId = ids.admin;
    const queue = await (await listCourseRequests(new Request("http://localhost/api/course-change-requests?status=open"))).json();
    expect(queue.find((item: { id: string }) => item.id === request.id)).toMatchObject({ status: "OPEN", submissionId });

    const answer = (body: object) =>
      answerCourseRequest(
        new Request(`http://localhost/api/course-change-requests/${request.id}`, { method: "PATCH", body: JSON.stringify(body) }),
        { params: Promise.resolve({ id: request.id }) },
      );
    expect((await answer({ status: "DECLINED" })).status).toBe(400);
    expect((await answer({ status: "DECLINED", response: "The 2023-2027 bulletin has 2 units." })).status).toBe(200);

    authState.userId = ids.hod;
    expect((await read()).requests[0]).toMatchObject({
      id: request.id,
      status: "DECLINED",
      response: "The 2023-2027 bulletin has 2 units.",
    });
  });
});

describe("Ask DAP (H6)", () => {
  const cycleId = "h6-cycle";
  const submissionId = "h6-submission";
  const officerId = "h6-officer";
  const context = { params: Promise.resolve({ id: submissionId }) };

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "H6", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "H6 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    // The DAP officer for school A (an Academic Planning admin linked to it, D1).
    await prisma.user.create({
      data: { id: officerId, email: `${officerId}@babcock.edu.ng`, firstName: "Ofe", lastName: "Officer", role: "ADMIN", schoolId: ids.schoolA },
    });
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    await prisma.activityLog.deleteMany({ where: { actorId: officerId } });
    await prisma.user.deleteMany({ where: { id: officerId } });
  });

  it("sends a question about a field to the school's officer, and shows the answer on the draft", async () => {
    const ask = (body: object) =>
      askDapRoute(new Request(`http://localhost/api/submissions/${submissionId}/questions`, { method: "POST", body: JSON.stringify(body) }), context);
    authState.userId = ids.hod;
    expect((await ask({ section: "overview", question: "Why?" })).status).toBe(400);
    const sent = await ask({ section: "overview", field: "Philosophy", question: "Must the philosophy name the programme?" });
    expect(sent.status).toBe(201);
    const question = await sent.json();
    expect(question).toMatchObject({ section: "overview", field: "Philosophy", status: "OPEN", officerId, officer: "Ofe Officer", askedBy: "Test Hod", overdue: false });
    expect(new Date(question.dueAt).getTime()).toBeGreaterThan(Date.now());

    // Someone who can't see the draft can't ask about it.
    authState.userId = ids.coordinator;
    const other = await prisma.submission.findFirst({ where: { programmeId: ids.programmeB }, select: { id: true } });
    if (other) {
      expect(
        (await askDapRoute(new Request("http://localhost", { method: "POST", body: JSON.stringify({ section: "overview", question: "Not my programme at all." }) }), { params: Promise.resolve({ id: other.id }) })).status,
      ).toBe(403);
    }

    // DAP's inbox, for DAP only; the officer can narrow it to their own.
    authState.userId = ids.hod;
    expect((await readDapInbox(new Request("http://localhost/api/dap-questions"))).status).toBe(403);
    authState.userId = officerId;
    const inbox = await (await readDapInbox(new Request("http://localhost/api/dap-questions?status=open&mine=1"))).json();
    expect(inbox.map((item: { id: string }) => item.id)).toContain(question.id);
    authState.userId = ids.admin;
    const notMine = await (await readDapInbox(new Request("http://localhost/api/dap-questions?status=open&mine=1"))).json();
    expect(notMine.map((item: { id: string }) => item.id)).not.toContain(question.id);

    authState.userId = officerId;
    const answered = await answerDapQuestion(
      new Request(`http://localhost/api/dap-questions/${question.id}`, { method: "PATCH", body: JSON.stringify({ answer: "Yes: name it, so it can't be mistaken for another programme." }) }),
      { params: Promise.resolve({ id: question.id }) },
    );
    expect(answered.status).toBe(200);

    authState.userId = ids.hod;
    const onDraft = await (await readDraftQuestions(new Request("http://localhost"), context)).json();
    expect(onDraft[0]).toMatchObject({ id: question.id, status: "ANSWERED", answeredBy: "Ofe Officer", overdue: false });
    expect(onDraft[0].answer).toContain("name it");
  });
});

describe("calendar settings screen (C4, C6)", () => {
  const cycleId = "c4-cycle";
  const context = { params: Promise.resolve({ id: cycleId }) };
  const settings = JSON.parse(readFileSync(join(process.cwd(), "data/calendar/2027-2031.json"), "utf8")) as CalendarSettings;

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "C4 calendar", createdById: ids.super } });
    await prisma.$transaction((tx) => applyCalendarSettings(tx, cycleId, settings));
  });

  afterAll(async () => {
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const change = (body: object) =>
    changeCalendar(new Request(`http://localhost/api/cycles/${cycleId}/calendar`, { method: "POST", body: JSON.stringify(body) }), context);
  const log = (action: string) => prisma.activityLog.findFirst({ where: { action, entityId: cycleId }, orderBy: { createdAt: "desc" } });

  it("is DAP's: Heads and Deans can't read or change it", async () => {
    authState.userId = ids.hod;
    expect((await readCalendarSettings(new Request("http://localhost"), context)).status).toBe(403);
    expect((await change({ action: "holiday", date: "2026-12-31", name: "New Year's Eve" })).status).toBe(403);
    authState.userId = ids.admin;
    const calendar = await (await readCalendarSettings(new Request("http://localhost"), context)).json();
    expect(calendar.phases).toHaveLength(10);
    expect(calendar.holidays.map((holiday: { name: string }) => holiday.name)).toContain("Christmas Day");
  });

  it("moves a phase or checkpoint only with a reason, logs it, and moves Submit's opening with it", async () => {
    authState.userId = ids.super;
    expect((await change({ action: "phase", phase: 1, opensAt: "2027-01-11", dueAt: "2027-03-18", reason: "short" })).status).toBe(400);
    expect((await change({ action: "phase", phase: 1, opensAt: "2027-03-22", dueAt: "2027-03-18", reason: "Senate asked for a week more." })).status).toBe(400);
    const moved = await change({ action: "phase", phase: 1, opensAt: "2027-01-11", dueAt: "2027-03-18", reason: "Senate asked for a week more.", notify: false });
    expect(moved.status).toBe(200);
    expect((await moved.json()).calendar.phases[0]).toMatchObject({ phase: 1, dueAt: "2027-03-18" });
    expect((await log("CALENDAR_PHASE_CHANGED"))?.description).toBe(
      "Changed Phase 1 (Departmental Drafting): due Thursday, March 11, 2027 to Thursday, March 18, 2027. Reason: Senate asked for a week more.",
    );
    // A phase that opens early also has a formal opening, which moves only when sent.
    expect((await change({ action: "phase", phase: 2, opensAt: "2027-01-11", formalOpensAt: "2027-04-12", dueAt: "2027-04-08", reason: "The Deans start a week later." })).status).toBe(400);
    const formal = await change({ action: "phase", phase: 2, opensAt: "2027-01-11", formalOpensAt: "2027-03-19", dueAt: "2027-04-08", reason: "The Deans start a week later.", notify: false });
    expect(formal.status).toBe(200);
    // The calendar screen shows the formal opening, so it can be changed there (December 8 re-plan).
    expect((await formal.json()).calendar.phases[1]).toMatchObject({ phase: 2, opensAt: "2027-01-11", formalOpensAt: "2027-03-19", dueAt: "2027-04-08" });
    expect((await log("CALENDAR_PHASE_CHANGED"))?.description).toBe(
      "Changed Phase 2 (School Board Harmonisation): due Thursday, April 1, 2027 to Thursday, April 8, 2027, formally opens Friday, March 19, 2027. Reason: The Deans start a week later.",
    );
    const unchanged = await change({ action: "phase", phase: 2, opensAt: "2027-01-11", dueAt: "2027-04-08", reason: "The Deans start a week later.", notify: false });
    expect((await unchanged.json()).calendar.phases[1]).toMatchObject({ phase: 2, dueAt: "2027-04-08" });
    expect((await prisma.cyclePhase.findFirstOrThrow({ where: { cycleId, phase: 2 } })).formalOpensAt?.toISOString().slice(0, 10)).toBe("2027-03-19");

    expect((await change({ action: "checkpoint", code: "SUBMIT_OPEN", dueAt: "2027-01-12", reason: "The checks go live a day later.", notify: false })).status).toBe(200);
    const cycle = await prisma.reviewCycle.findUniqueOrThrow({ where: { id: cycleId } });
    expect(cycle.submissionsOpenAt?.toISOString()).toBe("2027-01-11T23:00:00.000Z");
  });

  it("adds and removes holidays and quiet periods, sets quiet hours, and removes only after DELETE", async () => {
    authState.userId = ids.super;
    expect((await change({ action: "holiday", date: "2026-12-31", name: "New Year's Eve" })).status).toBe(200);
    expect((await change({ action: "holiday", date: "2026-12-31", name: "Again" })).status).toBe(409);
    expect((await change({ action: "quiet-period", from: "2027-04-02", to: "2027-04-01", label: "Easter" })).status).toBe(400);
    expect((await change({ action: "quiet-hours", weekdays: "6pm to 8am" })).status).toBe(400);
    expect((await change({ action: "quiet-hours", weekdays: "18:00-07:30", sabbath: "Friday 18:00 to Saturday 19:00" })).status).toBe(200);
    expect((await prisma.reviewCycle.findUniqueOrThrow({ where: { id: cycleId } })).quietHours).toMatchObject({ weekdays: "18:00-07:30" });

    const holiday = await prisma.cycleHoliday.findFirstOrThrow({ where: { cycleId, name: "New Year's Eve" } });
    const remove = (confirm?: string) =>
      removeCalendarEntry(
        new Request("http://localhost", { method: "DELETE", body: JSON.stringify({ kind: "holiday", itemId: holiday.id, ...(confirm && { confirm }) }) }),
        context,
      );
    expect((await remove()).status).toBe(400);
    expect((await remove("DELETE")).status).toBe(200);
    expect(await prisma.cycleHoliday.count({ where: { id: holiday.id } })).toBe(0);
    expect((await log("CALENDAR_HOLIDAY_REMOVED"))?.description).toContain("New Year's Eve");
  });

  it("grants an extension later than the phase's date, with a reason (C6: nothing locks, the date moves)", async () => {
    authState.userId = ids.super;
    expect((await change({ action: "extension", scope: "DEPARTMENT", targetId: ids.departmentA, phase: 1, newDueAt: "2027-03-12", reason: "Head of Department was ill for a week." })).status).toBe(400);
    expect((await change({ action: "extension", scope: "DEPARTMENT", targetId: ids.departmentA, phase: 1, newDueAt: "2027-03-25", reason: "x" })).status).toBe(400);
    const granted = await change({ action: "extension", scope: "DEPARTMENT", targetId: ids.departmentA, phase: 1, newDueAt: "2027-03-25", reason: "Head of Department was ill for a week." });
    expect(granted.status).toBe(200);
    const extension = (await granted.json()).calendar.extensions[0];
    expect(extension).toMatchObject({ scope: "DEPARTMENT", targetId: ids.departmentA, newDueAt: "2027-03-25", approvedBy: "Super Admin" });
    expect((await log("CALENDAR_EXTENSION_GRANTED"))?.description).toContain("to Thursday, March 25, 2027. Reason: Head of Department was ill for a week.");
  });
});

describe("the reminder agent (T3 to T6)", () => {
  const cycleId = "t3-cycle";
  const submissionId = "t3-submission";
  const settings = JSON.parse(readFileSync(join(process.cwd(), "data/calendar/2027-2031.json"), "utf8")) as CalendarSettings;

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "T3 agent cycle", createdById: ids.super, isActive: true } });
    await prisma.$transaction((tx) => applyCalendarSettings(tx, cycleId, settings));
    await prisma.submission.create({ data: { id: submissionId, title: "T3 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId } });
  });

  afterAll(async () => {
    await prisma.agentMessage.deleteMany({});
    await prisma.agentControl.deleteMany({});
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const control = (body: object) => controlAgent(new Request("http://localhost/api/agent", { method: "POST", body: JSON.stringify(body) }));

  it("dry-runs a date: who hears from it and why, writing nothing", async () => {
    const plan = await planDay("2027-01-21");
    const head = plan.find((item) => item.facts.deskKey === `HOD:${ids.hod}`);
    // The test Head never signed in and the draft is empty, so the desk is At risk too.
    expect(head?.decision).toMatchObject({ write: true, reasons: ["CP1 in 7 days", "At risk (every second working day)"] });
    expect(head?.preview.body).toContain("CP1 is in 7 days (Thursday, January 28, 2027).");
    expect(head?.preview.body).toContain(`/submissions/${submissionId}`);
    // A Saturday: nobody.
    expect((await planDay("2027-01-23")).every((item) => !item.decision.write)).toBe(true);
    expect(await prisma.agentMessage.count()).toBe(0);

    authState.userId = ids.hod;
    expect((await readAgent(new Request("http://localhost/api/agent?date=2027-01-21"))).status).toBe(403);
    authState.userId = ids.admin;
    const view = await (await readAgent(new Request("http://localhost/api/agent?date=2027-01-21"))).json();
    expect(view.plan.find((item: { deskKey: string }) => item.deskKey === `HOD:${ids.hod}`)).toMatchObject({ write: true, status: { status: "AT_RISK" } });
    expect(view.controls).toMatchObject({ sending: false, pausedAll: false });
  });

  it("prepares once, holds a paused desk, and never touches the drafts (T6)", async () => {
    const before = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { updatedAt: true } });
    expect((await prepareDay("2027-01-21", { useAi: false })).prepared).toBeGreaterThan(0);
    expect((await prepareDay("2027-01-21", { useAi: false })).prepared).toBe(0);
    const message = await prisma.agentMessage.findFirstOrThrow({ where: { deskKey: `HOD:${ids.hod}` } });
    expect(message).toMatchObject({ status: "PREPARED", writtenBy: "TEMPLATE" });
    expect(message.reasons).toContain("CP1 in 7 days");

    authState.userId = ids.admin;
    expect((await control({ action: "pause", deskKey: `HOD:${ids.hod}`, reason: "Head on leave this week" })).status).toBe(200);
    // CP1 in 2 days (Tuesday, January 26): written, but held while the desk is paused.
    await prepareDay("2027-01-26", { useAi: false });
    expect((await prisma.agentMessage.findFirstOrThrow({ where: { deskKey: `HOD:${ids.hod}`, forDate: new Date("2027-01-26T00:00:00Z") } })).status).toBe("HELD");
    expect((await control({ action: "resume", deskKey: `HOD:${ids.hod}` })).status).toBe(200);

    const after = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { updatedAt: true } });
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it("sends only when a Super Administrator has switched sending on, after the hour's hold", async () => {
    const at = new Date("2027-01-21T09:00:00+01:00");
    await prisma.agentMessage.updateMany({ where: { forDate: new Date("2027-01-21T00:00:00Z") }, data: { preparedAt: new Date("2027-01-21T07:00:00+01:00") } });
    expect(await sendDue(at)).toMatchObject({ sent: 0, because: "Sending is switched off." });

    authState.userId = ids.admin;
    expect((await control({ action: "sending", value: "on" })).status).toBe(403);
    authState.userId = ids.super;
    expect((await control({ action: "sending", value: "on" })).status).toBe(200);
    // Not in quiet hours (7:30 am is before 8:00).
    expect(await sendDue(new Date("2027-01-21T07:30:00+01:00"))).toMatchObject({ sent: 0, because: "It is outside 8:00 am to 6:00 pm." });
    // The test site has no email service, so the try is recorded as not sent.
    await sendDue(at);
    const tried = await prisma.agentMessage.findFirstOrThrow({ where: { deskKey: `HOD:${ids.hod}`, forDate: new Date("2027-01-21T00:00:00Z") } });
    expect(tried.status).toBe("FAILED");
    expect(await prisma.activityLog.count({ where: { action: "AGENT_MESSAGE_FAILED", entityId: tried.id } })).toBe(1);

    authState.userId = ids.admin;
    expect((await control({ action: "edit", messageId: tried.id, subject: "x", body: "short" })).status).toBe(400);
    expect((await control({ action: "hold", messageId: tried.id })).status).toBe(200);
  });
});

// Tasks F1 to F3: the readiness panel's checks, accepting a "Please check"
// with a reason, and the approve gate with its Super Administrator override.
describe("readiness checks and firm gates (F1 to F3)", () => {
  const cycleId = "f-checks-cycle";
  const submissionId = "f-checks-submission";
  const context = { params: Promise.resolve({ id: submissionId }) };

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "F checks", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "F Checks Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    await prepareDraftForSubmit(submissionId);
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { entityId: submissionId } });
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const checks = async (userId = ids.hod) => {
    authState.userId = userId;
    const response = await readChecks(new Request("http://localhost"), context);
    expect(response.status).toBe(200);
    return response.json();
  };
  const accept = (body: object, userId = ids.hod) => {
    authState.userId = userId;
    return acceptCheck(new Request("http://localhost", { method: "POST", body: JSON.stringify(body) }), context);
  };
  const act = (userId: string, action: string, extra: object = {}) => {
    authState.userId = userId;
    return transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...schoolBoardFor(action), ...overrideFor(userId), ...extra }),
      }),
      context,
    );
  };
  const content = (data: object) => prisma.submissionContent.update({ where: { submissionId }, data });

  it("lists what is open, and lets the Head accept a \"Please check\" with a reason, then take it back", async () => {
    expect(await checks()).toMatchObject({ ready: true, counts: { mustFix: 0, pleaseCheck: 0, accepted: 0 } });

    // Above 2.00, the minimum CGPA is a "Please check" for the Head (V26, W6).
    await content({ minimumCGPA: 2.5 });
    const open = await checks();
    expect(open).toMatchObject({ ready: true, counts: { mustFix: 0, pleaseCheck: 1 } });
    expect(open.results).toEqual([expect.objectContaining({ rule: "V26", key: "V26:2.5", level: "CHECK", section: "graduation", field: "minimumCGPA", accepted: null })]);

    // A "Must fix" can't be accepted away, and a reason is required.
    await content({ totalUnits: 999 });
    expect((await checks()).ready).toBe(false);
    expect((await accept({ key: "V1", reason: "The total is right, trust me." })).status).toBe(400);
    const { _sum } = await prisma.course.aggregate({ where: { submissionId }, _sum: { units: true } });
    await content({ totalUnits: _sum.units });
    expect((await accept({ key: "V26:2.5", reason: "short" })).status).toBe(400);
    // Only someone who can edit the draft accepts.
    expect((await accept({ key: "V26:2.5", reason: "Senate approved 2.50 for this programme in 2023." }, ids.dean)).status).toBe(403);

    expect((await accept({ key: "V26:2.5", reason: "Senate approved 2.50 for this programme in 2023." })).status).toBe(200);
    const accepted = await checks();
    expect(accepted).toMatchObject({ ready: true, counts: { pleaseCheck: 0, accepted: 1 }, open: 0 });
    expect(accepted.results[0].accepted).toMatchObject({ reason: "Senate approved 2.50 for this programme in 2023.", by: "Test Hod" });
    expect(await prisma.activityLog.count({ where: { entityId: submissionId, action: "CHECK_ACCEPTED" } })).toBe(1);

    expect((await accept({ key: "V26:2.5", withdraw: true })).status).toBe(200);
    expect(await checks()).toMatchObject({ counts: { pleaseCheck: 1, accepted: 0 } });
    expect(await prisma.activityLog.count({ where: { entityId: submissionId, action: "CHECK_ACCEPTANCE_WITHDRAWN" } })).toBe(1);
    // The acceptance is for that figure: a different one asks again.
    expect((await accept({ key: "V26:2.5", reason: "Senate approved 2.50 for this programme in 2023." })).status).toBe(200);
    await content({ minimumCGPA: 2.75 });
    expect(await checks()).toMatchObject({ counts: { pleaseCheck: 1, accepted: 0 } });
    await prisma.checkAcceptance.deleteMany({ where: { submissionId } });
    await content({ minimumCGPA: 2.0 });
  });

  it("refuses approval while a concern is open, but not for a suggestion, unless a Super Administrator overrides with a reason", async () => {
    expect((await act(ids.hod, "SUBMIT")).status).toBe(200);
    await prisma.comment.create({
      data: { submissionId, authorId: ids.dean, content: "You could also mention the workshop.", phase: 2, section: "overview", type: "SUGGESTION" },
    });
    await prisma.comment.create({
      data: { submissionId, authorId: ids.dean, content: "Please say more about the project.", phase: 2, section: "courses", type: "ISSUE" },
    });

    const refused = await act(ids.dean, "APPROVE");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "CHECKS_OPEN", issues: ["1 open concern to answer and resolve."] });

    const reason = "The Dean answered this comment in the School Board minutes of 3 December.";
    expect((await act(ids.dean, "APPROVE", { checksOverride: { reason } })).status).toBe(403);
    expect((await act(ids.super, "APPROVE", { checksOverride: { reason: "too short" } })).status).toBe(400);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { currentPhase: true } })).toEqual({ currentPhase: 2 });

    expect((await act(ids.super, "APPROVE", { checksOverride: { reason } })).status).toBe(200);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { currentPhase: true } })).toEqual({ currentPhase: 3 });
    const logged = await prisma.activityLog.findFirstOrThrow({
      where: { entityId: submissionId, action: "SUBMISSION_APPROVE" },
      select: { description: true, metadata: true },
    });
    expect(logged.description).toContain(`Approved past 1 open check (override): ${reason}`);
    expect(logged.metadata).toMatchObject({ checksOverride: { reason, open: ["V13:courses"] }, flagged: true });
  });
});

// Tasks W2 to W5: contact hours, named elective groups, and the credit
// numbers the app builds from them.
describe("contact hours, elective groups and the credit numbers (W2 to W5)", () => {
  const cycleId = "w-groups-cycle";
  const submissionId = "w-groups-submission";
  const otherId = "w-groups-other";
  const context = { params: Promise.resolve({ id: submissionId }) };

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "W groups", createdById: ids.super } });
    await prisma.submission.createMany({
      data: [
        { id: submissionId, title: "W Groups Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
        { id: otherId, title: "W Groups Other", programmeId: ids.programmeB, createdById: ids.super, cycleId },
      ],
    });
    await prepareDraftForSubmit(submissionId);
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { entityId: { in: [submissionId, otherId] } } });
    await prisma.submission.deleteMany({ where: { id: { in: [submissionId, otherId] } } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const json = (method: string, body: object) =>
    new Request("http://localhost", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const editCourse = (courseId: string, body: object) => {
    authState.userId = ids.hod;
    return updateCourseRow(
      new NextRequest(`http://localhost/api/courses/${courseId}`, { method: "PATCH", body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: courseId }) },
    );
  };
  const credits = async () => {
    authState.userId = ids.hod;
    return (await readCreditSummary(new Request("http://localhost"), context)).json();
  };
  const rulesNow = async () => {
    authState.userId = ids.hod;
    return ((await (await readChecks(new Request("http://localhost"), context)).json()).results as { rule: string; level: string; key: string }[]);
  };

  it("keeps contact hours on a course and asks to check units that don't match them", async () => {
    const course = await prisma.course.findFirstOrThrow({ where: { submissionId, code: "RDY 211" } });
    expect((await editCourse(course.id, { lectureHours: 700 })).status).toBe(400);
    expect((await editCourse(course.id, { lectureHours: -1 })).status).toBe(400);
    const lecture = course.units * 15;
    expect((await editCourse(course.id, { lectureHours: lecture, practicalHours: 0 })).status).toBe(200);
    expect(await prisma.course.findUniqueOrThrow({ where: { id: course.id }, select: { lectureHours: true, practicalHours: true } })).toEqual({
      lectureHours: lecture,
      practicalHours: 0,
    });
    expect((await rulesNow()).some((result) => result.rule === "V23")).toBe(false);
    expect((await editCourse(course.id, { lectureHours: lecture - 15 })).status).toBe(200);
    expect((await rulesNow()).find((result) => result.rule === "V23")).toMatchObject({ level: "CHECK" });
    // Cleared again: nothing to check.
    expect((await editCourse(course.id, { lectureHours: null, practicalHours: null })).status).toBe(200);
    expect((await rulesNow()).some((result) => result.rule === "V23")).toBe(false);
  });

  it("groups electives by name, counts what a student chooses, and removes a group only once DELETE is typed", async () => {
    authState.userId = ids.hod;
    expect((await addElectiveGroup(json("POST", { name: "", chooseUnits: 3 }), context)).status).toBe(400);
    expect((await addElectiveGroup(json("POST", { name: "300 level options", chooseUnits: 0 }), context)).status).toBe(400);
    const created = await addElectiveGroup(json("POST", { name: "300 level options", chooseUnits: 3 }), context);
    expect(created.status).toBe(201);
    const group = await created.json();
    expect((await addElectiveGroup(json("POST", { name: "300 Level Options", chooseUnits: 3 }), context)).status).toBe(409);
    authState.userId = ids.dean;
    expect((await addElectiveGroup(json("POST", { name: "Dean group", chooseUnits: 3 }), context)).status).toBe(403);

    // An empty group must be filled or removed (V25).
    expect((await rulesNow()).find((result) => result.rule === "V25")).toMatchObject({ level: "MUST" });

    // Two 300-level electives join it; a group on another draft is refused.
    const [first, second] = await Promise.all(
      ["RDY 311", "RDY 312"].map((code) => prisma.course.findFirstOrThrow({ where: { submissionId, code } })),
    );
    const before = (await credits()).totals.total;
    const elsewhere = await prisma.electiveGroup.create({ data: { submissionId: otherId, name: "Not here", chooseUnits: 3 } });
    expect((await editCourse(first.id, { electiveGroupId: elsewhere.id })).status).toBe(400);
    for (const course of [first, second]) {
      expect((await editCourse(course.id, { status: "ELECTIVE", electiveGroupId: group.id })).status).toBe(200);
    }
    authState.userId = ids.hod;
    const listed = await (await listElectiveGroups(new Request("http://localhost"), context)).json();
    expect(listed.groups).toEqual([
      { id: group.id, name: "300 level options", chooseUnits: 3, courses: ["RDY 311", "RDY 312"], offeredUnits: first.units + second.units },
    ]);
    // W3/W5: the totals count the 3 units chosen, not both courses.
    const after = await credits();
    expect(after.totals.total).toBe(before - first.units - second.units + 3);
    expect(after.graduationText).toContain(`at least ${after.totals.total} credits`);
    expect((await rulesNow()).filter((result) => result.rule === "V25")).toEqual([]);

    // Asking for more than the group offers must be fixed.
    const tooMany = first.units + second.units + 1;
    const changed = await changeElectiveGroup(json("PATCH", { chooseUnits: tooMany }), { params: Promise.resolve({ id: submissionId, groupId: group.id }) });
    expect(changed.status).toBe(200);
    expect((await rulesNow()).find((result) => result.rule === "V25")).toMatchObject({ level: "MUST", key: `V25:${group.id}:short` });

    const groupContext = { params: Promise.resolve({ id: submissionId, groupId: group.id }) };
    expect((await removeElectiveGroup(json("DELETE", {}), groupContext)).status).toBe(400);
    expect((await removeElectiveGroup(json("DELETE", { confirm: "DELETE" }), groupContext)).status).toBe(200);
    expect(await prisma.electiveGroup.count({ where: { id: group.id } })).toBe(0);
    expect(await prisma.course.count({ where: { id: { in: [first.id, second.id] }, electiveGroupId: null } })).toBe(2);
    expect(await prisma.activityLog.count({ where: { entityId: submissionId, action: { in: ["ELECTIVE_GROUP_ADDED", "ELECTIVE_GROUP_UPDATED", "ELECTIVE_GROUP_REMOVED"] } } })).toBe(3);
    // Ungrouped electives are a "Please check" and count in full again.
    expect((await rulesNow()).find((result) => result.rule === "V25")).toMatchObject({ level: "CHECK" });
    expect((await credits()).totals.total).toBe(before);
  });
});

// Task E4: the Dean and Head of Department are entered once, on the school
// and the department, and every programme there shows them (Q4: with the
// title and full name under the photo).
describe("the Dean and Head of Department, entered once (E4, Q4)", () => {
  const cycleId = "e4-cycle";
  const firstId = "e4-first";
  const secondId = "e4-second";
  const otherCycleId = "e4-cycle-2";

  beforeAll(async () => {
    await prisma.reviewCycle.createMany({
      data: [
        { id: cycleId, name: "E4", createdById: ids.super },
        { id: otherCycleId, name: "E4 second", createdById: ids.super },
      ],
    });
    await prisma.submission.createMany({
      data: [
        { id: firstId, title: "E4 First", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
        { id: secondId, title: "E4 Second", programmeId: ids.programmeA, createdById: ids.hod, cycleId: otherCycleId },
      ],
    });
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { action: "LEADER_UPDATED" } });
    await prisma.submission.deleteMany({ where: { id: { in: [firstId, secondId] } } });
    await prisma.reviewCycle.deleteMany({ where: { id: { in: [cycleId, otherCycleId] } } });
  });

  const read = async (id: string, userId = ids.hod) => {
    authState.userId = userId;
    const response = await readLeaders(new Request("http://localhost"), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    return (await response.json()).leaders;
  };
  const save = (id: string, body: object, userId = ids.hod) => {
    authState.userId = userId;
    return saveLeader(new Request("http://localhost", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  };

  it("saves the Dean's and Head's title, name and photo once for every programme there", async () => {
    await prisma.school.update({ where: { id: ids.schoolA }, data: { deanTitle: null, deanName: null, deanImageUrl: null } });
    await prisma.department.update({ where: { id: ids.departmentA }, data: { hodTitle: null, hodName: null, hodImageUrl: null } });
    // DAP, December 3, 2026: the record is the only source; a draft's old
    // copy of a photo is no longer shown.
    await prisma.submissionContent.create({ data: { submissionId: secondId, programmeInfo: { deanImageUrl: "/api/files/submissions/e4-second/dean.jpg" } } });
    expect((await read(secondId)).dean).toEqual({ title: null, name: null, imageUrl: null, capacity: "SUBSTANTIVE" });

    expect((await save(firstId, { role: "chair", name: "x" })).status).toBe(400);
    expect((await save(firstId, { role: "dean", imageUrl: "https://example.com/photo.jpg" }, ids.dean)).status).toBe(400);
    expect((await save(firstId, { role: "dean", title: "x".repeat(41) }, ids.dean)).status).toBe(400);
    // DAP, December 3, 2026: each record by its holder (or DAP): the Head
    // can't change the Dean's, and the Dean can, from any phase.
    expect((await save(firstId, { role: "dean", name: "Ada Dean" })).status).toBe(403);

    expect((await save(firstId, { role: "dean", title: "Prof.", name: "  Ada   Dean ", imageUrl: "/api/files/schools/a/dean.jpg?v=1" }, ids.dean)).status).toBe(200);
    expect((await save(firstId, { role: "hod", title: "Dr.", name: "Bo Head" })).status).toBe(200);

    // The other programme of the school shows the same Dean, photo included.
    expect(await read(secondId)).toEqual({
      dean: { title: "Prof.", name: "Ada Dean", imageUrl: "/api/files/schools/a/dean.jpg?v=1", capacity: "SUBSTANTIVE" },
      hod: { title: "Dr.", name: "Bo Head", imageUrl: null, capacity: "SUBSTANTIVE" },
    });
    expect(await prisma.activityLog.count({ where: { action: "LEADER_UPDATED", entityId: { in: [ids.schoolA, ids.departmentA] } } })).toBe(2);

    // V6 asks only for what is still missing.
    authState.userId = ids.hod;
    const checks = await (await readChecks(new Request("http://localhost"), { params: Promise.resolve({ id: firstId }) })).json();
    expect(checks.results.find((result: { rule: string }) => result.rule === "V6")).toMatchObject({
      level: "MUST",
      message: "Add the Head of Department's photo.",
    });
  });
});

// Task G3: when two people edit the same field, the second is warned and
// chooses; nobody's words are lost silently.
describe("two people editing the same field (G3)", () => {
  const cycleId = "g3-cycle";
  const submissionId = "g3-submission";
  const context = { params: Promise.resolve({ id: submissionId }) };

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "G3", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "G3 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    await prisma.submissionContent.create({ data: { submissionId, mission: "The first mission.", vision: "The first vision." } });
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { entityId: submissionId } });
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const save = (userId: string, body: object) => {
    authState.userId = userId;
    return updateSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      context,
    );
  };
  const stored = () => prisma.submissionContent.findUniqueOrThrow({ where: { submissionId }, select: { mission: true, vision: true } });

  it("refuses to overwrite a field someone else saved since, until the person chooses", async () => {
    // The coordinator saves a new mission first.
    expect((await save(ids.coordinator, { content: { mission: "The coordinator's mission." }, previous: { mission: "The first mission." } })).status).toBe(200);

    // The Head, who still saw the first mission, saves theirs: refused, with the field and who.
    const refused = await save(ids.hod, {
      content: { mission: "The Head's mission.", vision: "The first vision." },
      previous: { mission: "The first mission." },
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "EDIT_CONFLICT", fields: ["mission"], labels: ["Mission"], by: "Programme Coordinator" });
    expect((await stored()).mission).toBe("The coordinator's mission.");

    // A field nobody else touched saves as usual.
    expect((await save(ids.hod, { content: { vision: "The Head's vision." }, previous: { vision: "The first vision." } })).status).toBe(200);

    // "Keep my version": the Head's mission replaces the other.
    expect((await save(ids.hod, { content: { mission: "The Head's mission." }, previous: { mission: "The first mission." }, force: true })).status).toBe(200);
    expect(await stored()).toEqual({ mission: "The Head's mission.", vision: "The Head's vision." });
  });
});

// Task U3: an "Undo" link after a delete puts back what the person just
// deleted; older deletions are restored from the Archive by DAP.
describe("Undo after a delete (U3)", () => {
  const cycleId = "u3-cycle";
  const submissionId = "u3-submission";

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "U3", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "U3 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
  });

  afterAll(async () => {
    await prisma.archivedRecord.deleteMany({ where: { entityType: "COURSE_ROW", label: { contains: "U3T" } } });
    await prisma.activityLog.deleteMany({ where: { entityId: submissionId } });
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const remove = (courseIds: string[]) => {
    authState.userId = ids.hod;
    return deleteCourseRows(
      new NextRequest("http://localhost/api/courses/bulk", {
        method: "DELETE",
        body: JSON.stringify({ submissionId, ids: courseIds, confirm: "DELETE" }),
      }),
    );
  };
  const undo = (userId: string, entityIds: string[], entityType = "COURSE_ROW") => {
    authState.userId = userId;
    return undoDelete(new Request("http://localhost", { method: "POST", body: JSON.stringify({ entityType, entityIds }) }));
  };

  it("puts back the person's own just-deleted rows, and nothing else", async () => {
    const [first, second] = await Promise.all(
      ["U3T 101", "U3T 102"].map((code, index) =>
        prisma.course.create({ data: { submissionId, code, title: `Undo course ${index + 1}`, units: 2, level: 100, semester: index + 1 } }),
      ),
    );
    expect((await remove([first.id, second.id])).status).toBe(200);
    expect(await prisma.course.count({ where: { submissionId } })).toBe(0);

    // Someone else can't undo the Head's delete; only Undoable kinds are accepted.
    expect((await undo(ids.coordinator, [first.id])).status).toBe(409);
    expect((await undo(ids.hod, [first.id], "SCHOOL")).status).toBe(400);

    const undone = await undo(ids.hod, [first.id]);
    expect(undone.status).toBe(200);
    expect(await undone.json()).toMatchObject({ restored: 1 });
    expect(await prisma.course.findUnique({ where: { id: first.id }, select: { code: true } })).toEqual({ code: "U3T 101" });

    // After two minutes the link is gone: DAP restores from the Archive.
    await prisma.archivedRecord.updateMany({ where: { entityId: second.id }, data: { archivedAt: new Date(Date.now() - 5 * 60 * 1000) } });
    expect((await undo(ids.hod, [second.id])).status).toBe(409);
    expect(await prisma.course.count({ where: { id: second.id } })).toBe(0);
  });
});

// Task G8: a department with several programmes copies a section's words to
// its other programmes, then adjusts each.
describe("copying a section to the department's other programmes (G8)", () => {
  const cycleId = "g8-cycle";
  const sourceId = "g8-source";
  const siblingId = "g8-sibling";
  const outsideId = "g8-outside";
  const siblingProgramme = "g8-programme-a2";

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "G8", createdById: ids.super } });
    await prisma.programme.create({ data: { id: siblingProgramme, name: "Test Programme A2", code: "TPA2", departmentId: ids.departmentA } });
    await prisma.submission.createMany({
      data: [
        { id: sourceId, title: "G8 Source", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
        { id: siblingId, title: "G8 Sibling", programmeId: siblingProgramme, createdById: ids.hod, cycleId },
        { id: outsideId, title: "G8 Outside", programmeId: ids.programmeB, createdById: ids.super, cycleId },
      ],
    });
    await prisma.submissionContent.createMany({
      data: [
        { submissionId: sourceId, mission: "Our shared mission.", vision: "Our shared vision.", objectives: ["Teach well"], totalUnits: 160 },
        { submissionId: siblingId, mission: "An older mission.", totalUnits: 150, carriedFields: ["mission", "utmeRequirements"] },
      ],
    });
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { entityId: { in: [sourceId, siblingId, outsideId] } } });
    await prisma.submission.deleteMany({ where: { id: { in: [sourceId, siblingId, outsideId] } } });
    await prisma.programme.deleteMany({ where: { id: siblingProgramme } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const context = { params: Promise.resolve({ id: sourceId }) };
  const copy = (body: object) => {
    authState.userId = ids.hod;
    return copySection(new Request("http://localhost", { method: "POST", body: JSON.stringify(body) }), context);
  };

  it("lists the department's other programmes and copies only the section's words", async () => {
    authState.userId = ids.hod;
    const listed = await (await listCopyTargets(new Request("http://localhost/?section=overview"), context)).json();
    expect(listed.programmes).toEqual([{ id: siblingId, name: "Test Programme A2", hasWords: true, canWrite: true }]);

    expect((await copy({ section: "staff", targetIds: [siblingId] })).status).toBe(400);
    expect((await copy({ section: "overview", targetIds: [outsideId] })).status).toBe(400);
    expect((await copy({ section: "admission", targetIds: [siblingId] })).status).toBe(400); // nothing written yet

    const copied = await copy({ section: "overview", targetIds: [siblingId] });
    expect(copied.status).toBe(200);
    expect(await copied.json()).toEqual({ copied: ["Test Programme A2"] });
    expect(
      await prisma.submissionContent.findUniqueOrThrow({
        where: { submissionId: siblingId },
        select: { mission: true, vision: true, objectives: true, totalUnits: true, carriedFields: true },
      }),
    ).toEqual({
      mission: "Our shared mission.",
      vision: "Our shared vision.",
      objectives: ["Teach well"],
      // Programme numbers are not copied; the copied field is no longer carried text.
      totalUnits: 150,
      carriedFields: ["utmeRequirements"],
    });
    expect(await prisma.activityLog.count({ where: { entityId: siblingId, action: "SECTION_COPIED" } })).toBe(1);
  });
});

// Task H7: the AI helper explains a comment; it changes nothing on the draft.
describe("the AI helper (H7)", () => {
  const cycleId = "h7-cycle";
  const submissionId = "h7-submission";
  const context = { params: Promise.resolve({ id: submissionId }) };
  let commentId = "";

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "H7", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "H7 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    commentId = (
      await prisma.comment.create({ data: { submissionId, authorId: ids.dean, content: "Say who the programme is for.", phase: 1, section: "overview" } })
    ).id;
  });

  afterAll(async () => {
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const ask = (userId: string, body: object) => {
    authState.userId = userId;
    return askHelper(new Request("http://localhost", { method: "POST", body: JSON.stringify(body) }), context);
  };

  it("only helps someone who can edit the draft, with one of its own comments", async () => {
    expect((await ask(ids.dean, { action: "explain-comment", commentId })).status).toBe(403);
    expect((await ask(ids.hod, { action: "rewrite-everything" })).status).toBe(400);
    expect((await ask(ids.hod, { action: "explain-comment", commentId: "not-here" })).status).toBe(404);
    const before = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { updatedAt: true } });
    // Without the AI service (as in tests) it says so; nothing on the draft changes either way.
    const answer = await ask(ids.hod, { action: "explain-comment", commentId });
    expect([200, 503]).toContain(answer.status);
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { updatedAt: true } })).updatedAt).toEqual(before.updatedAt);
  });
});

// Task G2: lecturers see only the courses their Head gives them; committee
// members read and comment; only the Head accepts and submits.
describe("lecturers and committee members (G2)", () => {
  const cycleId = "g2-cycle";
  const submissionId = "g2-submission";
  const otherId = "g2-other";
  const context = { params: Promise.resolve({ id: submissionId }) };
  let lecturerId = "";
  let memberId = "";

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "G2", createdById: ids.super } });
    await prisma.submission.createMany({
      data: [
        { id: submissionId, title: "G2 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
        { id: otherId, title: "G2 Other", programmeId: ids.programmeB, createdById: ids.super, cycleId },
      ],
    });
    await prepareDraftForSubmit(submissionId);
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { OR: [{ entityId: { in: [submissionId, otherId] } }, { actorId: { in: [lecturerId, memberId].filter(Boolean) } }] } });
    await prisma.submission.deleteMany({ where: { id: { in: [submissionId, otherId] } } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
    await prisma.mfaVerification.deleteMany({ where: { userId: { in: [lecturerId, memberId].filter(Boolean) } } });
    await prisma.userProgramme.deleteMany({ where: { userId: { in: [lecturerId, memberId].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { id: { in: [lecturerId, memberId].filter(Boolean) } } });
  });

  const json = (method: string, body: object) =>
    new Request("http://localhost", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const signIn = async (userId: string) => {
    await prisma.mfaVerification.createMany({ data: [{ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" }], skipDuplicates: true });
    authState.userId = userId;
  };

  it("lets the Head add a lecturer and give them a course; the lecturer sees that course only", async () => {
    authState.userId = ids.hod;
    expect((await addLecturer(json("POST", { email: "someone@gmail.com", firstName: "Ada", lastName: "Lecturer" }))).status).toBe(400);
    const added = await addLecturer(json("POST", { email: "ada.lecturer@babcock.edu.ng", firstName: "Ada", lastName: "Lecturer" }));
    expect(added.status).toBe(200);
    lecturerId = (await added.json()).userId;
    expect(await prisma.user.findUniqueOrThrow({ where: { id: lecturerId }, select: { role: true, departmentId: true } })).toEqual({
      role: "LECTURER",
      departmentId: ids.departmentA,
    });

    const course = await prisma.course.findFirstOrThrow({ where: { submissionId, code: "RDY 211" } });
    const other = await prisma.course.findFirstOrThrow({ where: { submissionId, code: "RDY 212" } });
    const assigned = await assignCourseRoute(json("POST", { courseId: course.id, lecturerId }), context);
    expect(assigned.status).toBe(200);
    expect((await assigned.json()).counts).toMatchObject({ ASSIGNED: 1, READY: 0, ACCEPTED: 0 });

    await signIn(lecturerId);
    // Nothing of the programme but their course.
    expect((await getSubmission(new NextRequest(`http://localhost/api/submissions/${submissionId}`), context)).status).toBe(403);
    expect((await listCourses(new NextRequest(`http://localhost/api/courses?submissionId=${submissionId}`))).status).toBe(403);
    expect((await listSubmissions(new NextRequest("http://localhost/api/submissions"))).status).toBe(403);
    const mine = await (await myCourses()).json();
    expect(mine.courses.map((item: { course: { code: string } }) => item.course.code)).toEqual(["RDY 211"]);

    const write = (courseId: string, outcomes: string[]) =>
      saveCourseDescription(json("PUT", { learningOutcomes: outcomes, courseContent: "Topics of the course, in order." }), { params: Promise.resolve({ id: courseId }) });
    expect((await write(other.id, ["Explain one"])).status).toBe(403);
    expect((await write(course.id, ["Explain one"])).status).toBe(200);
    const assignmentId = mine.courses[0].id;
    const ready = () => markCourseReady(new Request("http://localhost", { method: "POST" }), { params: Promise.resolve({ assignmentId }) });
    expect((await ready()).status).toBe(400); // fewer than three outcomes
    expect((await write(course.id, ["Explain one", "Apply two", "Evaluate three"])).status).toBe(200);
    expect((await ready()).status).toBe(200);
    // With the Head now: the lecturer can't change it.
    expect((await write(course.id, ["Explain one", "Apply two", "Evaluate four"])).status).toBe(403);

    // V20: the Head decides before submitting; only the Head decides.
    authState.userId = ids.hod;
    const results = (await (await readChecks(new Request("http://localhost"), context)).json()).results as { rule: string; level: string }[];
    expect(results.find((result) => result.rule === "V20")).toMatchObject({ level: "MUST" });
    authState.userId = ids.coordinator;
    expect((await decideAssignmentRoute(json("PATCH", { assignmentId, action: "accept" }), context)).status).toBe(403);
    authState.userId = ids.hod;
    expect((await decideAssignmentRoute(json("PATCH", { assignmentId, action: "return", note: "short" }), context)).status).toBe(400);
    expect((await decideAssignmentRoute(json("PATCH", { assignmentId, action: "return", note: "Add the practical sessions to the content." }), context)).status).toBe(200);
    await signIn(lecturerId);
    expect((await myCourses().then((res) => res.json())).courses[0]).toMatchObject({ status: "RETURNED", note: "Add the practical sessions to the content.", canEdit: true });
    expect((await ready()).status).toBe(200);
    authState.userId = ids.hod;
    const accepted = await decideAssignmentRoute(json("PATCH", { assignmentId, action: "accept" }), context);
    expect((await accepted.json()).counts).toMatchObject({ ACCEPTED: 1 });
    const after = (await (await readChecks(new Request("http://localhost"), context)).json()).results as { rule: string }[];
    expect(after.some((result) => result.rule === "V20")).toBe(false);
  });

  it("holds a lecturer to the sections the Dean flagged, like the Head (DAP, December 29, 2026)", async () => {
    const course = await prisma.course.findFirstOrThrow({ where: { submissionId, code: "RDY 211" } });
    const spare = await prisma.course.findFirstOrThrow({ where: { submissionId, code: "RDY 212" } });
    const { id: assignmentId } = await prisma.courseAssignment.findUniqueOrThrow({ where: { courseId: course.id } });
    const place = { params: Promise.resolve({ id: course.id }) };
    const write = () => saveCourseDescription(json("PUT", { learningOutcomes: ["Explain one", "Apply two", "Evaluate three"], courseContent: "Topics of the course, revised." }), place);
    const text = () => prisma.courseDescription.findUniqueOrThrow({ where: { courseId: course.id }, select: { courseContent: true } });
    const state = (status: "ASSIGNED" | "RETURNED" | "ACCEPTED") => prisma.courseAssignment.update({ where: { id: assignmentId }, data: { status } });
    const before = await text();

    // The Dean returns the programme for Programme Overview only, while a course is with the lecturer.
    await state("RETURNED");
    const sentBack = await prisma.phaseTransition.create({ data: { submissionId, fromPhase: 2, toPhase: 1, action: "RETURN", performedById: ids.dean } });
    const flag = (section: string) =>
      prisma.comment.create({ data: { submissionId, authorId: ids.dean, content: "Please revise this.", phase: 1, section, type: "REVISION", transitionId: sentBack.id } });
    await flag("overview");
    await prisma.submission.update({ where: { id: submissionId }, data: { status: "CORRECTIONS_REQUIRED" } });

    await signIn(lecturerId);
    const refused = await write();
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toMatch(/^The programme was sent back by the Dean for changes to other sections, so Course Details can be read but not changed\./);
    expect(await text()).toEqual(before);
    expect((await aiFirstDraft(new Request("http://localhost", { method: "POST" }), place)).status).toBe(403);
    const graced = await checkGrace(
      new NextRequest("http://localhost/api/grace-check", {
        method: "POST",
        body: JSON.stringify({ type: "course", courseId: course.id, title: course.title, content: "Topics of the course, revised." }),
      }),
    );
    expect(graced.status).toBe(403);
    expect((await graced.json()).error).toContain("Course Details can be read but not changed");
    expect((await markCourseReady(new Request("http://localhost", { method: "POST" }), { params: Promise.resolve({ assignmentId }) })).status).toBe(409);
    expect((await (await myCourses()).json()).courses[0]).toMatchObject({ canEdit: false, heldReason: expect.stringContaining("sent back by the Dean") });

    // The Head can't hand over a course the lecturer couldn't change, but can still accept the work or take a course back.
    authState.userId = ids.hod;
    const given = await assignCourseRoute(json("POST", { courseId: spare.id, lecturerId }), context);
    expect(given.status).toBe(409);
    expect((await given.json()).error).toContain("only the sections the Dean flagged can change (Programme Overview)");
    expect(await prisma.courseAssignment.count({ where: { courseId: spare.id } })).toBe(0);
    expect((await decideAssignmentRoute(json("PATCH", { assignmentId, action: "return", note: "Add the practical sessions." }), context)).status).toBe(409);
    expect((await decideAssignmentRoute(json("PATCH", { assignmentId, action: "accept" }), context)).status).toBe(200);
    expect((await assignCourseRoute(json("POST", { courseId: spare.id, lecturerId: null }), context)).status).toBe(200);

    // Once Course Details is flagged too, the lecturer works as usual.
    await flag("descriptions");
    expect((await decideAssignmentRoute(json("PATCH", { assignmentId, action: "return", note: "Add the practical sessions." }), context)).status).toBe(200);
    await signIn(lecturerId);
    expect((await (await myCourses()).json()).courses[0]).toMatchObject({ canEdit: true, heldReason: null });
    expect((await write()).status).toBe(200);

    await state("ACCEPTED");
    await prisma.comment.deleteMany({ where: { transitionId: sentBack.id } });
    await prisma.phaseTransition.delete({ where: { id: sentBack.id } });
    await prisma.submission.update({ where: { id: submissionId }, data: { status: "DRAFT" } });
  });

  it("offers an AI first draft only to whoever may write the course (B11)", async () => {
    const course = await prisma.course.findFirstOrThrow({ where: { submissionId, code: "RDY 212" } });
    const draft = () => aiFirstDraft(new Request("http://localhost", { method: "POST" }), { params: Promise.resolve({ id: course.id }) });
    await signIn(lecturerId);
    expect((await draft()).status).toBe(403); // not their course
    authState.userId = ids.dean;
    expect((await draft()).status).toBe(403); // can't edit the draft at Phase 1
    authState.userId = ids.hod;
    const before = await prisma.courseDescription.findUnique({ where: { courseId: course.id }, select: { courseContent: true } });
    // Without the AI service (as in tests) it says so; either way nothing is saved.
    expect([200, 503]).toContain((await draft()).status);
    expect(await prisma.courseDescription.findUnique({ where: { courseId: course.id }, select: { courseContent: true } })).toEqual(before);
  });

  it("lets a committee member read and comment on their programme, and change nothing", async () => {
    authState.userId = ids.hod;
    const named = await nameCommitteeMember(
      json("POST", { email: "bo.committee@babcock.edu.ng", firstName: "Bo", lastName: "Committee", programmeIds: [ids.programmeA] }),
    );
    expect(named.status).toBe(200);
    memberId = (await named.json()).userId;

    await signIn(memberId);
    expect((await getSubmission(new NextRequest(`http://localhost/api/submissions/${submissionId}`), context)).status).toBe(200);
    expect((await getSubmission(new NextRequest(`http://localhost/api/submissions/${otherId}`), { params: Promise.resolve({ id: otherId }) })).status).toBe(403);
    const listed = await (await listSubmissions(new NextRequest("http://localhost/api/submissions"))).json();
    const listedIds = (Array.isArray(listed) ? listed : listed.submissions ?? listed.items).map((item: { id: string }) => item.id);
    expect(listedIds).toContain(submissionId);
    expect(listedIds).not.toContain(otherId);
    expect((await createComment(new NextRequest(`http://localhost/api/submissions/${submissionId}/comments`, { method: "POST", body: JSON.stringify({ content: "Please name the employers you work with.", section: "overview", type: "SUGGESTION" }) }), context)).status).toBe(201);
    const edited = await updateSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}`, { method: "PUT", body: JSON.stringify({ content: { mission: "Changed by the committee." } }) }),
      context,
    );
    expect(edited.status).toBe(403);
    // The Staff Directory section of their programme, without email addresses; no other department's.
    await prisma.staff.create({
      data: { id: "g2-staff", title: "DR", gender: "FEMALE", surname: "Reader", firstName: "Test", highestQualification: "PHD", academicRank: "LECTURER_I", email: "g2.staff@babcock.edu.ng", departmentId: ids.departmentA },
    });
    const staff = await listStaff(new Request(`http://localhost/api/staff?departmentId=${ids.departmentA}`));
    expect(staff.status).toBe(200);
    const row = ((await staff.json()) as { id: string; email: string | null }[]).find((item) => item.id === "g2-staff");
    expect(row).toMatchObject({ id: "g2-staff", email: null });
    await prisma.staff.delete({ where: { id: "g2-staff" } });
    expect((await listStaff(new Request(`http://localhost/api/staff?departmentId=${ids.departmentB}`))).status).toBe(403);
    expect((await listStaff(new Request("http://localhost/api/staff"))).status).toBe(403);
    // Pages written for the older roles refuse them outright.
    expect((await readAssignments(new Request("http://localhost"), context)).status).toBe(403);
  });
});

// Task F4: DAP can let a course past the GRACE gate with a reason. V15:
// titles are tidied on save and the person is told what changed.
describe("DAP's GRACE exemption (F4) and titles fixed for you (V15)", () => {
  const cycleId = "f4-cycle";
  const submissionId = "f4-submission";
  const context = { params: Promise.resolve({ id: submissionId }) };

  beforeAll(async () => {
    await prisma.reviewCycle.create({ data: { id: cycleId, name: "F4", createdById: ids.super } });
    await prisma.submission.create({
      data: { id: submissionId, title: "F4 Bulletin", programmeId: ids.programmeA, createdById: ids.hod, cycleId },
    });
    await prepareDraftForSubmit(submissionId);
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany({ where: { entityId: submissionId } });
    await prisma.submission.deleteMany({ where: { id: submissionId } });
    await prisma.reviewCycle.deleteMany({ where: { id: cycleId } });
  });

  const submit = () => {
    authState.userId = ids.hod;
    return transitionSubmission(
      new NextRequest(`http://localhost/api/submissions/${submissionId}/transition`, { method: "POST", body: JSON.stringify({ action: "SUBMIT" }) }),
      context,
    );
  };

  it("lets no exemption past the GRACE gate at Submit (December 2, 2026)", async () => {
    const course = await prisma.course.findFirstOrThrow({ where: { submissionId, code: "RDY 101" } });
    await prisma.courseDescription.update({ where: { courseId: course.id }, data: { graceStatus: "NEEDS_REVISION", gracePass: false } });
    expect(await (await submit()).json()).toMatchObject({ code: "GRACE_COMPLIANCE_REQUIRED" });

    const exempt = (userId: string, reason: string) => {
      authState.userId = userId;
      return grantExemption(new Request("http://localhost", { method: "POST", body: JSON.stringify({ reason }) }), { params: Promise.resolve({ id: course.id }) });
    };
    const reason = "Senate approved this course's wording in 2023; GRACE review deferred.";
    expect((await exempt(ids.hod, reason)).status).toBe(403);
    // Site restructure, December 2, 2026: calendar exceptions, GRACE exemptions included, are the Super Administrator's.
    expect((await exempt(ids.admin, reason)).status).toBe(403);
    const ended = await exempt(ids.super, reason);
    expect(ended.status).toBe(410);
    expect((await ended.json()).code).toBe("GRACE_EXEMPTIONS_ENDED");
    // An exemption recorded before the change no longer lets the course through.
    await prisma.graceExemption.create({ data: { courseId: course.id, reason, grantedById: ids.super } });
    expect(await (await submit()).json()).toMatchObject({ code: "GRACE_COMPLIANCE_REQUIRED" });

    // The Super Administrator may still take an old one off the record.
    authState.userId = ids.super;
    expect((await takeBackExemption(new Request("http://localhost", { method: "DELETE" }), { params: Promise.resolve({ id: course.id }) })).status).toBe(200);
    expect(await prisma.graceExemption.count({ where: { courseId: course.id } })).toBe(0);
  });

  it("tidies a title on save and says what it changed", async () => {
    const draft = "f4-titles";
    await prisma.submission.create({
      data: { id: draft, title: "F4 Titles", programmeId: ids.programmeA, createdById: ids.hod, cycleId: "f4-cycle-2" },
    }).catch(async () => {
      await prisma.reviewCycle.create({ data: { id: "f4-cycle-2", name: "F4 two", createdById: ids.super } });
      await prisma.submission.create({ data: { id: draft, title: "F4 Titles", programmeId: ids.programmeA, createdById: ids.hod, cycleId: "f4-cycle-2" } });
    });
    try {
      authState.userId = ids.hod;
      const created = await createCourseRow(
        new NextRequest("http://localhost/api/courses", {
          method: "POST",
          body: JSON.stringify({ submissionId: draft, code: "ttl 201", title: "TTL 201: advanced ict for economists ii", units: 3, level: 200, semester: 1 }),
        }),
      );
      expect(created.status).toBe(201);
      const body = await created.json();
      expect(body.title).toBe("Advanced ICT for Economists II");
      expect(body.fixedForYou).toBe('TTL 201: "TTL 201: advanced ict for economists ii" is saved as "Advanced ICT for Economists II".');
      const same = await updateCourseRow(
        new NextRequest(`http://localhost/api/courses/${body.id}`, { method: "PATCH", body: JSON.stringify({ title: "Advanced ICT for Economists II" }) }),
        { params: Promise.resolve({ id: body.id }) },
      );
      expect((await same.json()).fixedForYou).toBeNull();
    } finally {
      await prisma.submission.deleteMany({ where: { id: draft } });
      await prisma.reviewCycle.deleteMany({ where: { id: "f4-cycle-2" } });
    }
  });
});
