/**
 * Task B12: changes to the Course Catalogue after DAP signs it off (task B9).
 *
 * - From sign-off, the Course Catalogue's facts (code, title, units, level,
 *   semester, type, owner, availability and the short summary) change only
 *   through a change request that Academic Planning approves. The teaching
 *   text (outcomes and content) is still written by the course's owner, as
 *   before (rule W16).
 * - A Head of Department asks for changes to courses their department owns;
 *   Academic Planning to any course, or for a new course.
 * - Someone other than the person who asked approves it (a Super
 *   Administrator may approve their own).
 * - An approved change reaches every programme that uses the course, and the
 *   affected Heads of Department are told in the next morning's run.
 * - The Course Catalogue keeps a version for each cycle: every applied change records
 *   the course before and after, with the cycle it fell in.
 */
import type { CourseType, Prisma, UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import { findSameCodeCourse, sameCodeMessage } from "@/lib/courses/code-key";
import { SEMESTER_RULE_MESSAGE, UNITS_RULE_MESSAGE, isValidCourseUnits, parseCourseSemester } from "@/lib/courses/course-rules";
import { cleanCourseTitle, formatCourseCode, isValidCourseCode } from "@/lib/validation/name-format";
import { propagateMasterCourseChanges } from "@/lib/courses/propagation";
import { formatDate } from "@/lib/dates/format";
import { isEmailConfigured, sendEmail } from "@/lib/email/resend";
import { renderEmail } from "@/lib/email/notifications";
import { getSiteUrl } from "@/lib/site-url";

export const COURSE_TYPES: CourseType[] = ["GENERAL", "CORE", "ELECTIVE", "REQUIRED", "GST_NUC", "GST_BU"];
export const COURSE_LEVELS = [100, 200, 300, 400, 500, 600];
export const REASON_LENGTH = { min: 10, max: 1000 } as const;

/** The Course Catalogue's facts that change only by request after sign-off. */
export const REGISTRY_FACT_FIELDS = ["code", "title", "units", "level", "semester", "type", "description", "ownership", "ownerDeptId", "discoverable", "prerequisiteIds"] as const;
/** What a Head of Department may ask to change on their own courses. */
const HEAD_FIELDS = ["title", "units", "level", "semester", "type", "description"] as const;
/** What Academic Planning may also change. */
const DAP_FIELDS = [...HEAD_FIELDS, "discoverable", "ownerDeptId"] as const;

export const FIELD_WORDS: Record<string, string> = {
  code: "code",
  title: "title",
  units: "units",
  level: "level",
  semester: "semester",
  type: "type",
  description: "summary",
  discoverable: "availability",
  ownerDeptId: "owning department",
};

export class RegistryChangeError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

type Actor = { id: string; role: UserRole; departmentId: string | null };
const isDap = (role: UserRole) => role === "ADMIN" || role === "SUPER_ADMIN";

/** The active cycle's Catalogue sign-off, if DAP has signed it off. */
export async function registrySignOff() {
  const cycle = await prisma.reviewCycle.findFirst({
    where: { isActive: true, archivedAt: null },
    orderBy: { startedAt: "desc" },
    select: { id: true, name: true, registrySignedOffAt: true, registrySignedOffById: true },
  });
  return cycle;
}

/**
 * The refusal for a direct change to the Course Catalogue's facts after sign-off, or
 * null while they may change directly.
 */
export async function registryLockedResponse(touchedFields?: string[]): Promise<NextResponse | null> {
  if (touchedFields && !touchedFields.some((field) => (REGISTRY_FACT_FIELDS as readonly string[]).includes(field))) return null;
  const cycle = await registrySignOff();
  if (!cycle?.registrySignedOffAt) return null;
  return NextResponse.json(
    {
      error: `The Course Catalogue was signed off on ${formatDate(cycle.registrySignedOffAt)}. Ask for this change on the Catalogue Changes page; Academic Planning approves it, and it then reaches every programme that uses the course.`,
      code: "REGISTRY_SIGNED_OFF",
    },
    { status: 409 },
  );
}

type FactChanges = {
  code?: string;
  title?: string;
  units?: number;
  level?: number;
  semester?: number | null;
  type?: CourseType;
  description?: string | null;
  discoverable?: boolean;
  ownerDeptId?: string | null;
};

/** Checks the proposed values; returns only the ones that differ from the course as it is. */
export async function readFactChanges(
  raw: unknown,
  role: UserRole,
  existing: { code: string; title: string; units: number; level: number; semester: number | null; type: CourseType; description: string | null; discoverable: boolean; ownerDeptId: string | null } | null,
): Promise<FactChanges> {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const allowed: readonly string[] = existing ? (isDap(role) ? DAP_FIELDS : HEAD_FIELDS) : [...DAP_FIELDS, "code"];
  const asked = Object.keys(input).filter((key) => input[key] !== undefined);
  const refused = asked.filter((key) => !allowed.includes(key));
  if (refused.length) throw new RegistryChangeError(`These can't be asked for here: ${refused.join(", ")}.`, 403);

  const changes: FactChanges = {};
  if (input.code !== undefined) {
    if (typeof input.code !== "string" || !isValidCourseCode(input.code)) {
      throw new RegistryChangeError("Invalid course code. Use a format such as COS 101, or BU-COS 101 for a Babcock-specific course.");
    }
    const same = await findSameCodeCourse(input.code);
    if (same) throw new RegistryChangeError(sameCodeMessage(same), 409);
    changes.code = formatCourseCode(input.code);
  }
  const code = changes.code ?? existing?.code ?? "";
  if (input.title !== undefined) {
    const title = typeof input.title === "string" ? cleanCourseTitle(input.title, code) : "";
    if (!title) throw new RegistryChangeError("Give the course title.");
    if (title !== existing?.title) changes.title = title;
  }
  if (input.units !== undefined) {
    if (!isValidCourseUnits(input.units)) throw new RegistryChangeError(UNITS_RULE_MESSAGE);
    if (input.units !== existing?.units) changes.units = input.units;
  }
  if (input.level !== undefined) {
    if (!COURSE_LEVELS.includes(Number(input.level))) throw new RegistryChangeError("Choose a level from 100 to 600.");
    if (Number(input.level) !== existing?.level) changes.level = Number(input.level);
  }
  if (input.semester !== undefined) {
    const semester = parseCourseSemester(input.semester);
    if (semester === undefined) throw new RegistryChangeError(SEMESTER_RULE_MESSAGE);
    if (semester !== existing?.semester) changes.semester = semester;
  }
  if (input.type !== undefined) {
    if (!COURSE_TYPES.includes(input.type as CourseType)) throw new RegistryChangeError("Choose a valid course type.");
    if (input.type !== existing?.type) changes.type = input.type as CourseType;
  }
  if (input.description !== undefined) {
    const description = typeof input.description === "string" ? input.description.trim().slice(0, 2000) : "";
    if ((description || null) !== (existing?.description ?? null)) changes.description = description || null;
  }
  if (input.discoverable !== undefined) {
    if (typeof input.discoverable !== "boolean") throw new RegistryChangeError("Say whether the course is available to add.");
    if (input.discoverable !== existing?.discoverable) changes.discoverable = input.discoverable;
  }
  if (input.ownerDeptId !== undefined) {
    const id = typeof input.ownerDeptId === "string" && input.ownerDeptId ? input.ownerDeptId : null;
    if (id && !(await prisma.department.findUnique({ where: { id }, select: { id: true } }))) {
      throw new RegistryChangeError("That department wasn't found.");
    }
    if (id !== (existing?.ownerDeptId ?? null)) changes.ownerDeptId = id;
  }
  if (!existing) {
    if (!changes.code || !changes.title || changes.units === undefined || !changes.level) {
      throw new RegistryChangeError("A new course needs its code, title, units and level.");
    }
  } else if (Object.keys(changes).length === 0) {
    throw new RegistryChangeError("Nothing would change: these are already the course's values.");
  }
  return changes;
}

function readReason(value: unknown): string {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length < REASON_LENGTH.min || reason.length > REASON_LENGTH.max) {
    throw new RegistryChangeError(`Say why, in ${REASON_LENGTH.min} to ${REASON_LENGTH.max} characters.`);
  }
  return reason;
}

/** A Head of Department or Academic Planning asks for a change, or a new course. */
export async function requestRegistryChange(
  user: Actor,
  input: { masterCourseId?: unknown; changes?: unknown; reason?: unknown },
) {
  if (user.role !== "HOD" && !isDap(user.role)) throw new RegistryChangeError("Only Heads of Department and Academic Planning ask for Catalogue changes.", 403);
  const reason = readReason(input.reason);
  const courseId = typeof input.masterCourseId === "string" && input.masterCourseId ? input.masterCourseId : null;
  const course = courseId
    ? await prisma.masterCourse.findUnique({
        where: { id: courseId },
        select: { id: true, code: true, title: true, units: true, level: true, semester: true, type: true, description: true, discoverable: true, ownerDeptId: true },
      })
    : null;
  if (courseId && !course) throw new RegistryChangeError("That Catalogue course wasn't found.", 404);
  if (!course && !isDap(user.role)) throw new RegistryChangeError("Ask Academic Planning to add a new course to the Course Catalogue.", 403);
  if (course && !isDap(user.role) && (!user.departmentId || course.ownerDeptId !== user.departmentId)) {
    throw new RegistryChangeError(`${course.code} isn't one of your department's courses. Ask its owning department, or DAP.`, 403);
  }
  if (course) {
    const pending = await prisma.registryChangeRequest.findFirst({ where: { masterCourseId: course.id, status: "OPEN" }, select: { id: true } });
    if (pending) throw new RegistryChangeError(`${course.code} already has a change waiting for Academic Planning. Wait for it, or ask DAP to decline it first.`, 409);
  }
  const changes = await readFactChanges(input.changes, user.role, course);
  const request = await prisma.$transaction(async (tx) => {
    const created = await tx.registryChangeRequest.create({
      data: { kind: course ? "EDIT" : "ADD", masterCourseId: course?.id ?? null, changes: changes as Prisma.InputJsonValue, reason, requestedById: user.id },
    });
    await recordActivity(
      {
        actorId: user.id,
        action: "REGISTRY_CHANGE_REQUESTED",
        entityType: course ? "MASTER_COURSE" : "REGISTRY",
        entityId: course?.id ?? created.id,
        description: course
          ? `Asked to change the ${Object.keys(changes).map((key) => FIELD_WORDS[key] ?? key).join(", ")} of ${course.code}: ${reason}`
          : `Asked to add ${changes.code} ${changes.title} to the Course Catalogue: ${reason}`,
        metadata: { requestId: created.id, changes },
      },
      tx,
    );
    return created;
  });
  return request;
}

const SNAPSHOT = {
  code: true,
  title: true,
  units: true,
  level: true,
  semester: true,
  type: true,
  description: true,
  discoverable: true,
  ownership: true,
  ownerDeptId: true,
  ownerSchoolId: true,
} as const;

/** Academic Planning approves (and applies) or declines a request. */
export async function decideRegistryChange(user: Actor, requestId: string, input: { decision?: unknown; response?: unknown }) {
  if (!isDap(user.role)) throw new RegistryChangeError("Only Academic Planning decides Catalogue changes.", 403);
  const decision = input.decision;
  if (decision !== "APPROVE" && decision !== "DECLINE") throw new RegistryChangeError("Approve or decline it.");
  const response = typeof input.response === "string" ? input.response.trim().slice(0, 1000) : "";
  if (decision === "DECLINE" && response.length < 10) throw new RegistryChangeError("Say why it is declined, in at least 10 characters.");
  const request = await prisma.registryChangeRequest.findUnique({ where: { id: requestId } });
  if (!request) throw new RegistryChangeError("That request wasn't found.", 404);
  if (request.status !== "OPEN") throw new RegistryChangeError("That request has already been decided.", 409);
  if (request.requestedById === user.id && user.role !== "SUPER_ADMIN") {
    throw new RegistryChangeError("You asked for this change, so someone else in Academic Planning approves it.", 403);
  }

  if (decision === "DECLINE") {
    await prisma.$transaction(async (tx) => {
      await tx.registryChangeRequest.update({ where: { id: requestId }, data: { status: "DECLINED", response, decidedById: user.id, decidedAt: new Date() } });
      await recordActivity(
        {
          actorId: user.id,
          action: "REGISTRY_CHANGE_DECLINED",
          entityType: request.masterCourseId ? "MASTER_COURSE" : "REGISTRY",
          entityId: request.masterCourseId ?? request.id,
          description: `Declined a Catalogue change: ${response}`,
          metadata: { requestId },
        },
        tx,
      );
    });
    return { status: "DECLINED" as const, programmes: [] as string[] };
  }

  const changes = request.changes as FactChanges;
  const cycle = await registrySignOff();
  const { courseId } = await prisma.$transaction(async (tx) => {
    let courseId = request.masterCourseId;
    let before: Prisma.InputJsonValue | null = null;
    if (courseId) {
      const current = await tx.masterCourse.findUnique({ where: { id: courseId }, select: SNAPSHOT });
      if (!current) throw new RegistryChangeError("The course was removed from the Course Catalogue after this was asked.", 409);
      before = current as unknown as Prisma.InputJsonValue;
      await tx.masterCourse.update({
        where: { id: courseId },
        data: { ...changes, ...(changes.ownerDeptId !== undefined && { ownership: changes.ownerDeptId ? "DEPARTMENT" : undefined }) },
      });
    } else {
      if (changes.code && (await findSameCodeCourse(changes.code))) throw new RegistryChangeError(`${changes.code} is already in the Course Catalogue.`, 409);
      const created = await tx.masterCourse.create({
        data: {
          code: changes.code!,
          title: changes.title!,
          units: changes.units!,
          level: changes.level!,
          semester: changes.semester ?? null,
          type: changes.type ?? "CORE",
          description: changes.description ?? null,
          discoverable: changes.discoverable ?? true,
          ownerDeptId: changes.ownerDeptId ?? null,
          ownership: "DEPARTMENT",
        },
        select: { id: true },
      });
      courseId = created.id;
    }
    const after = await tx.masterCourse.findUniqueOrThrow({ where: { id: courseId }, select: SNAPSHOT });
    await tx.masterCourseVersion.create({
      data: {
        masterCourseId: courseId,
        cycleId: cycle?.id ?? null,
        changeRequestId: request.id,
        ...(before && { before }),
        after: after as unknown as Prisma.InputJsonValue,
        changedById: user.id,
      },
    });
    await tx.registryChangeRequest.update({
      where: { id: requestId },
      data: { status: "APPROVED", response: response || null, decidedById: user.id, decidedAt: new Date(), masterCourseId: courseId },
    });
    await recordActivity(
      {
        actorId: user.id,
        action: "REGISTRY_CHANGE_APPROVED",
        entityType: "MASTER_COURSE",
        entityId: courseId,
        description: request.masterCourseId
          ? `Approved and applied a change to ${after.code}: ${Object.keys(changes).map((key) => FIELD_WORDS[key] ?? key).join(", ")}.`
          : `Approved and added ${after.code} ${after.title} to the Course Catalogue.`,
        metadata: { requestId, changes },
      },
      tx,
    );
    return { courseId };
  });

  // Every open draft that uses the course gets the new facts (drafts under
  // review, approved or archived stay as they are).
  let programmes: string[] = [];
  if (request.masterCourseId) {
    const result = await propagateMasterCourseChanges({
      id: courseId,
      title: changes.title,
      units: changes.units,
      level: changes.level,
      semester: changes.semester,
    });
    programmes = result.affectedProgrammes;
  }
  return { status: "APPROVED" as const, programmes };
}

/** Heads of Department whose programmes use the course in the active cycle (or link to it). */
export async function affectedHeads(masterCourseId: string) {
  const [links, rows] = await Promise.all([
    prisma.programmeCourse.findMany({ where: { courseId: masterCourseId }, select: { programme: { select: { departmentId: true, name: true } } } }),
    prisma.course.findMany({
      where: { masterCourseId, submission: { cycle: { isActive: true, archivedAt: null } } },
      select: { submission: { select: { programme: { select: { departmentId: true, name: true } } } } },
    }),
  ]);
  const programmes = new Map<string, Set<string>>();
  for (const programme of [...links.map((link) => link.programme), ...rows.map((row) => row.submission.programme)]) {
    programmes.set(programme.departmentId, (programmes.get(programme.departmentId) ?? new Set()).add(programme.name));
  }
  const heads = await prisma.user.findMany({
    where: { role: "HOD", isActive: true, departmentId: { in: [...programmes.keys()] } },
    select: { id: true, email: true, departmentId: true, invitedAt: true },
  });
  return heads.map((head) => ({ ...head, programmes: [...(programmes.get(head.departmentId!) ?? [])].sort() }));
}

/**
 * Tells the affected Heads of Department about approved changes not yet
 * told, once a day from the morning run. Someone not yet invited to the
 * platform isn't emailed. Returns how many emails went.
 */
export async function tellHeadsAboutRegistryChanges(): Promise<{ requests: number; emails: number }> {
  // Without email, they wait until it is set up.
  if (!isEmailConfigured()) return { requests: 0, emails: 0 };
  const waiting = await prisma.registryChangeRequest.findMany({
    where: { status: "APPROVED", headsTold: null, masterCourseId: { not: null } },
    orderBy: { decidedAt: "asc" },
    take: 50,
    select: { id: true, kind: true, changes: true, masterCourseId: true, masterCourse: { select: { code: true, title: true } } },
  });
  let emails = 0;
  for (const request of waiting) {
    if (request.kind !== "EDIT" || !request.masterCourse) {
      await prisma.registryChangeRequest.update({ where: { id: request.id }, data: { headsTold: 0 } });
      continue;
    }
    const heads = (await affectedHeads(request.masterCourseId!)).filter((head) => head.invitedAt);
    let told = 0;
    {
      const fields = Object.keys(request.changes as Record<string, unknown>).map((key) => FIELD_WORDS[key] ?? key);
      for (const head of heads) {
        const content = renderEmail({
          heading: `${request.masterCourse.code} changed in the Course Catalogue`,
          intro: `Academic Planning approved a change to ${request.masterCourse.code} ${request.masterCourse.title}, a course your programmes use. Open drafts already show it; check it still reads well in each programme.`,
          details: [
            ["What changed", fields.join(", ")],
            ["Your programmes", head.programmes.join(", ")],
          ],
          link: `${getSiteUrl()}/registry-changes`,
          linkLabel: "See the change",
        });
        if (await sendEmail({ to: [head.email], subject: `Catalogue change: ${request.masterCourse.code}`, ...content })) told += 1;
      }
    }
    emails += told;
    await prisma.registryChangeRequest.update({ where: { id: request.id }, data: { headsTold: told } });
  }
  return { requests: waiting.length, emails };
}
