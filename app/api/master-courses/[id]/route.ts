import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { findSameCodeCourse, sameCodeMessage } from "@/lib/courses/code-key";
import {
  SEMESTER_RULE_MESSAGE,
  UNITS_RULE_MESSAGE,
  isValidCourseUnits,
  parseCourseSemester,
} from "@/lib/courses/course-rules";
import {
  cleanCourseTitle,
  isValidCourseCode,
  formatCourseCode,
} from "@/lib/validation/name-format";
import { requireApiUser } from "@/lib/api-auth";
import { propagateMasterCourseChanges } from "@/lib/courses/propagation";
import { recordActivity } from "@/lib/activity-log";
import {
  archiveRecord,
  deleteBlockers,
  inUseResponse,
  requireDeleteConfirmation,
} from "@/lib/archive";
import { NO_ACCESS, couldNot } from "@/lib/messages";
import { registryLockedResponse } from "@/lib/courses/registry-changes";

// Valid enum values
const VALID_COURSE_TYPES = [
  "GENERAL",
  "CORE",
  "ELECTIVE",
  "REQUIRED",
  "GST_NUC",
  "GST_BU",
];
const VALID_OWNERSHIP = ["DEPARTMENT", "SCHOOL", "INSTITUTIONAL"];
const VALID_LEVELS = [100, 200, 300, 400, 500, 600];

// GET /api/master-courses/[id] - Get a single master course
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;

    const { id } = await params;

    const course = await prisma.masterCourse.findUnique({
      where: { id },
      include: {
        ownerDepartment: {
          select: { id: true, name: true, code: true },
        },
        ownerSchool: {
          select: { id: true, name: true, code: true },
        },
        programmeLinks: {
          include: {
            programme: {
              select: { id: true, name: true, code: true },
            },
          },
        },
        prerequisites: {
          select: { id: true, code: true, title: true },
        },
        _count: {
          select: { programmeLinks: true, submissionCourses: true },
        },
      },
    });

    if (!course) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }

    return NextResponse.json(course);
  } catch (error) {
    console.error("Failed to fetch master course:", error);
    return NextResponse.json(
      { error: couldNot("load course") },
      { status: 500 },
    );
  }
}

// PATCH /api/master-courses/[id] - Update master course and propagate changes
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireApiUser(["HOD", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const body = await request.json();
    const {
      code,
      title,
      units,
      type,
      ownership,
      level,
      semester,
      description,
      learningOutcomes,
      courseContent,
      labWork,
      entrepreneurialAspect,
      ownerDeptId,
      discoverable,
      prerequisiteIds,
    } = body;

    // B12: after sign-off, the Course Catalogue's facts change only by approved request.
    const locked = await registryLockedResponse(Object.keys(body ?? {}).filter((key) => body[key] !== undefined));
    if (locked) return locked;

    // Check if course exists
    const existing = await prisma.masterCourse.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }

    const isAdministrator = ["ADMIN", "SUPER_ADMIN"].includes(auth.user.role);
    const isHostingHod =
      auth.user.role === "HOD" &&
      Boolean(auth.user.departmentId) &&
      existing.ownerDeptId === auth.user.departmentId &&
      existing.ownership === "INSTITUTIONAL" &&
      ["GST_NUC", "GST_BU"].includes(existing.type);
    if (!isAdministrator && !isHostingHod) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }
    if (
      isHostingHod &&
      [code, type, ownership, ownerDeptId, discoverable, prerequisiteIds].some(
        (value) => value !== undefined,
      )
    ) {
      return NextResponse.json(
        {
          error:
            "Hosting HoDs may edit GST teaching details, but Catalogue ownership and availability are managed by Academic Planning.",
        },
        { status: 403 },
      );
    }

    // Build update data
    const updateData: Record<string, unknown> = {};

    if (code !== undefined) {
      if (!isValidCourseCode(code)) {
        return NextResponse.json(
          { error: "Invalid course code. Use a format such as COS 101, or BU-COS 101 for a Babcock-specific course." },
          { status: 400 },
        );
      }
      updateData.code = formatCourseCode(code);
      // One code, one course, however it is spaced (B3).
      const sameCode = await findSameCodeCourse(code, id);
      if (sameCode) {
        return NextResponse.json({ error: sameCodeMessage(sameCode) }, { status: 409 });
      }
    }
    if (title !== undefined) updateData.title = cleanCourseTitle(title, code ?? existing.code);
    if (units !== undefined) {
      if (!isValidCourseUnits(units)) {
        return NextResponse.json({ error: UNITS_RULE_MESSAGE }, { status: 400 });
      }
      updateData.units = units;
    }
    if (type !== undefined) {
      if (!VALID_COURSE_TYPES.includes(type)) {
        return NextResponse.json(
          { error: "Invalid course type" },
          { status: 400 },
        );
      }
      updateData.type = type;
    }
    if (ownership !== undefined) {
      if (!VALID_OWNERSHIP.includes(ownership)) {
        return NextResponse.json(
          { error: "Invalid ownership" },
          { status: 400 },
        );
      }
      updateData.ownership = ownership;
    }
    if (level !== undefined) {
      if (!VALID_LEVELS.includes(level)) {
        return NextResponse.json({ error: "Invalid level" }, { status: 400 });
      }
      updateData.level = level;
    }
    if (semester !== undefined) {
      // 1, 2, or null for a sessional course with no semester (B13)
      const parsedSemester = parseCourseSemester(semester);
      if (parsedSemester === undefined) {
        return NextResponse.json({ error: SEMESTER_RULE_MESSAGE }, { status: 400 });
      }
      updateData.semester = parsedSemester;
    }
    if (description !== undefined) updateData.description = description || null;
    if (learningOutcomes !== undefined) {
      if (!Array.isArray(learningOutcomes)) {
        return NextResponse.json(
          { error: "Learning outcomes must be a list." },
          { status: 400 },
        );
      }
      updateData.learningOutcomes = learningOutcomes
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean);
    }
    if (courseContent !== undefined)
      updateData.courseContent = courseContent || null;
    if (labWork !== undefined) updateData.labWork = labWork || null;
    if (entrepreneurialAspect !== undefined) {
      updateData.entrepreneurialAspect = entrepreneurialAspect || null;
    }
    if (ownerDeptId !== undefined) {
      if (ownerDeptId) {
        const department = await prisma.department.findUnique({
          where: { id: ownerDeptId },
          select: { id: true },
        });
        if (!department) {
          return NextResponse.json(
            { error: "Hosting department not found." },
            { status: 400 },
          );
        }
      }
      updateData.ownerDeptId = ownerDeptId || null;
    }
    if (discoverable !== undefined)
      updateData.discoverable = Boolean(discoverable);

    // Handle prerequisite updates
    let prerequisiteConnect = undefined;
    if (prerequisiteIds !== undefined && Array.isArray(prerequisiteIds)) {
      prerequisiteConnect = {
        set: prerequisiteIds.map((pid: string) => ({ id: pid })),
      };
    }

    // Update the master course
    const course = await prisma.masterCourse.update({
      where: { id },
      data: {
        ...updateData,
        ...(prerequisiteConnect && { prerequisites: prerequisiteConnect }),
      },
      include: {
        ownerDepartment: { select: { id: true, name: true, code: true } },
        ownerSchool: { select: { id: true, name: true, code: true } },
        prerequisites: { select: { id: true, code: true, title: true } },
      },
    });

    // Propagate changes to linked submission courses
    const propagationResult = await propagateMasterCourseChanges({
      id,
      title: title !== undefined ? cleanCourseTitle(title, code ?? existing.code) : undefined,
      units,
      level,
      semester,
      learningOutcomes:
        learningOutcomes !== undefined
          ? learningOutcomes
              .filter((item: unknown): item is string => typeof item === "string")
              .map((item: string) => item.trim())
              .filter(Boolean)
          : undefined,
      courseContent:
        courseContent !== undefined ? courseContent || null : undefined,
      labWork: labWork !== undefined ? labWork || null : undefined,
      entrepreneurialAspect:
        entrepreneurialAspect !== undefined
          ? entrepreneurialAspect || null
          : undefined,
    });

    await recordActivity({
      actorId: auth.user.id,
      action: "REGISTRY_COURSE_UPDATED",
      entityType: "MASTER_COURSE",
      entityId: id,
      description: `Updated Catalogue course ${course.code} - ${course.title}.`,
      metadata: {
        fields: Object.keys(updateData),
        propagatedToSubmissions: propagationResult.updatedCount,
      },
    });

    return NextResponse.json({
      course,
      propagation: propagationResult,
    });
  } catch (error) {
    console.error("Failed to update master course:", error);
    return NextResponse.json(
      { error: couldNot("update course") },
      { status: 500 },
    );
  }
}

// DELETE /api/master-courses/[id] - Delete master course
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const locked = await registryLockedResponse();
    if (locked) return locked;
    const course = await prisma.masterCourse.findUnique({
      where: { id },
      include: { prerequisites: { select: { id: true } } },
    });
    if (!course) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }

    const blockers = await deleteBlockers("MASTER_COURSE", id);
    if (blockers.length) return inUseResponse("Catalogue course", blockers);
    const unconfirmed = await requireDeleteConfirmation(request, "Catalogue course");
    if (unconfirmed) return unconfirmed;

    const { prerequisites, ...columns } = course;
    await prisma.$transaction(async (tx) => {
      await recordActivity(
        {
          actorId: auth.user.id,
          action: "REGISTRY_COURSE_DELETED",
          entityType: "MASTER_COURSE",
          entityId: id,
          description: `Deleted Catalogue course ${course.code} - ${course.title}. It can be restored from the Archive.`,
        },
        tx,
      );
      await archiveRecord(tx, {
        entityType: "MASTER_COURSE",
        entityId: id,
        label: `${course.code} - ${course.title}`,
        data: { ...columns, prerequisiteIds: prerequisites.map((p) => p.id) },
        actorId: auth.user.id,
      });
      await tx.masterCourse.delete({ where: { id } });
    });

    return NextResponse.json({ success: true, archived: true });
  } catch (error) {
    console.error("Failed to delete master course:", error);
    return NextResponse.json(
      { error: couldNot("delete course") },
      { status: 500 },
    );
  }
}
