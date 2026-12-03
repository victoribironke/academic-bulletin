/**
 * Course Propagation Logic
 *
 * Handles automatic updates to linked programmes when master courses are modified.
 * Tracks dependencies for borrowed/service courses and manages GDS visibility.
 */

import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { prepareCourseGraceState } from "@/lib/courses/grace-compliance";
import { NOT_IN_ARCHIVED_CYCLE } from "@/lib/cycles/archive";

type Database = typeof prisma | Prisma.TransactionClient;

// Types for propagation
interface PropagationResult {
  success: boolean;
  updatedCount: number;
  affectedProgrammes: string[];
  errors: string[];
}

interface MasterCourseUpdate {
  id: string;
  title?: string;
  units?: number;
  level?: number;
  semester?: number | null;
  type?: string;
  learningOutcomes?: string[];
  courseContent?: string | null;
  labWork?: string | null;
  entrepreneurialAspect?: string | null;
}

/**
 * Propagate changes from a master course to all linked submission courses.
 * When a master course is updated, all courses in submissions that reference
 * this master course should be updated accordingly.
 */
export async function propagateMasterCourseChanges(
  update: MasterCourseUpdate,
  options: {
    /** Run inside the caller's transaction; an error is then thrown, not reported. */
    db?: Database;
    /** A draft row that already holds the change (W16: the owner's own row). */
    exceptCourseId?: string;
  } = {},
): Promise<PropagationResult> {
  const db = options.db ?? prisma;
  const errors: string[] = [];
  const affectedProgrammes: string[] = [];

  try {
    // Find all courses linked to this master course
    // Drafts in archived cycles stay exactly as they were.
    const linkedCourses = await db.course.findMany({
      where: {
        masterCourseId: update.id,
        submission: NOT_IN_ARCHIVED_CYCLE,
        ...(options.exceptCourseId && { id: { not: options.exceptCourseId } }),
      },
      include: {
        submission: {
          select: {
            id: true,
            status: true,
            programme: {
              select: {
                id: true,
                name: true,
                code: true,
              },
            },
          },
        },
      },
    });

    // Build update data from the master course changes
    const updateData: Record<string, unknown> = {};
    if (update.title !== undefined) updateData.title = update.title;
    if (update.units !== undefined) updateData.units = update.units;
    if (update.level !== undefined) updateData.level = update.level;
    if (update.semester !== undefined) updateData.semester = update.semester;

    const descriptionUpdate: Prisma.CourseDescriptionUncheckedUpdateInput = {};
    if (update.learningOutcomes !== undefined) {
      descriptionUpdate.learningOutcomes = update.learningOutcomes;
    }
    if (update.courseContent !== undefined) {
      descriptionUpdate.courseContent = update.courseContent;
    }
    if (update.labWork !== undefined) descriptionUpdate.labWork = update.labWork;
    if (update.entrepreneurialAspect !== undefined) {
      descriptionUpdate.entrepreneurialAspect = update.entrepreneurialAspect;
    }

    // Skip if no fields to update
    if (
      Object.keys(updateData).length === 0 &&
      Object.keys(descriptionUpdate).length === 0
    ) {
      return {
        success: true,
        updatedCount: 0,
        affectedProgrammes: [],
        errors: [],
      };
    }

    // Update only courses that are still editable (never alter a bulletin that
    // is already under review or approved).
    const draftCourses = linkedCourses.filter(
      (c) =>
        c.submission?.status === "DRAFT" ||
        c.submission?.status === "CORRECTIONS_REQUIRED",
    );

    // Track affected programmes
    draftCourses.forEach((c) => {
      const progName = c.submission?.programme?.name;
      if (progName && !affectedProgrammes.includes(progName)) {
        affectedProgrammes.push(progName);
      }
    });

    // Update courses in batch
    const courseIds = draftCourses.map((c) => c.id);

    // B14: a programme's own units, semester or level stay as they are. DAP,
    // December 3, 2026: so do its own title, learning outcomes and course
    // content, so a change made for one programme never rewrites another's.
    const overrideLinks = courseIds.length
      ? await db.programmeCourse.findMany({
          where: {
            courseId: update.id,
            OR: [
              { unitsOverride: { not: null } },
              { semesterOverride: { not: null } },
              { levelOverride: { not: null } },
              { titleOverride: { not: null } },
              { learningOutcomesOverride: { not: Prisma.DbNull } },
              { courseContentOverride: { not: null } },
            ],
          },
          select: {
            programmeId: true,
            unitsOverride: true,
            semesterOverride: true,
            levelOverride: true,
            titleOverride: true,
            learningOutcomesOverride: true,
            courseContentOverride: true,
          },
        })
      : [];
    const ownValues = new Map(overrideLinks.map((link) => [link.programmeId, link]));

    if (courseIds.length > 0) {
      if (Object.keys(updateData).length > 0) {
        const groups = new Map<string, { data: Record<string, unknown>; ids: string[] }>();
        for (const course of draftCourses) {
          const own = ownValues.get(course.submission.programme.id);
          const data = { ...updateData };
          if (own?.titleOverride != null && "title" in data) data.title = own.titleOverride;
          if (own?.unitsOverride != null && "units" in data) data.units = own.unitsOverride;
          if (own?.semesterOverride != null && "semester" in data) data.semester = own.semesterOverride;
          if (own?.levelOverride != null && "level" in data) data.level = own.levelOverride;
          const key = JSON.stringify(data);
          const group = groups.get(key) ?? { data, ids: [] };
          group.ids.push(course.id);
          groups.set(key, group);
        }
        for (const group of groups.values()) {
          await db.course.updateMany({
            where: { id: { in: group.ids } },
            data: group.data,
          });
        }
      }

      if (Object.keys(descriptionUpdate).length > 0) {
        for (const course of draftCourses) {
          // DAP, December 3, 2026: the programme's own text stays as it is.
          const own = ownValues.get(course.submission.programme.id);
          const keepOutcomes = own?.learningOutcomesOverride != null;
          const keepContent = own?.courseContentOverride != null;
          const courseUpdate: Prisma.CourseDescriptionUncheckedUpdateInput = { ...descriptionUpdate };
          if (keepOutcomes) delete courseUpdate.learningOutcomes;
          if (keepContent) delete courseUpdate.courseContent;
          if (Object.keys(courseUpdate).length === 0) continue;
          const currentDescription = await db.courseDescription.findUnique({
            where: { courseId: course.id },
            select: { learningOutcomes: true, courseContent: true },
          });
          const nextLearningOutcomes =
            (keepOutcomes ? undefined : update.learningOutcomes) ?? currentDescription?.learningOutcomes ?? [];
          const nextCourseContent =
            update.courseContent !== undefined && !keepContent
              ? update.courseContent
              : currentDescription?.courseContent;
          const graceState = await prepareCourseGraceState(db, {
            title: own?.titleOverride ?? update.title ?? course.title,
            learningOutcomes: nextLearningOutcomes,
            courseContent: nextCourseContent,
          });
          await db.courseDescription.upsert({
            where: { courseId: course.id },
            create: {
              courseId: course.id,
              submissionId: course.submission.id,
              learningOutcomes: (keepOutcomes ? (own?.learningOutcomesOverride as string[] | null) : update.learningOutcomes) || [],
              courseContent: (keepContent ? own?.courseContentOverride : update.courseContent) || null,
              labWork: update.labWork || null,
              entrepreneurialAspect: update.entrepreneurialAspect || null,
              ...graceState,
            },
            update: { ...courseUpdate, ...graceState },
          });
        }
      }
    }

    // Log courses that couldn't be updated (non-draft)
    const nonDraftCount = linkedCourses.length - draftCourses.length;
    if (nonDraftCount > 0) {
      errors.push(
        `${nonDraftCount} courses in non-editable submissions were not updated`,
      );
    }

    return {
      success: true,
      updatedCount: courseIds.length,
      affectedProgrammes,
      errors,
    };
  } catch (error) {
    if (options.db) throw error;
    console.error("Course propagation error:", error);
    return {
      success: false,
      updatedCount: 0,
      affectedProgrammes: [],
      errors: [
        `Propagation failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      ],
    };
  }
}

/**
 * Get all programmes that use a specific master course.
 */
export async function getProgrammesUsingCourse(
  masterCourseId: string,
): Promise<{ id: string; name: string; code: string; isCore: boolean }[]> {
  const links = await prisma.programmeCourse.findMany({
    where: { courseId: masterCourseId },
    include: {
      programme: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
    },
  });

  return links.map((l) => ({
    id: l.programme.id,
    name: l.programme.name,
    code: l.programme.code,
    isCore: l.isCore,
  }));
}

/**
 * Get all master courses available to a programme based on ownership rules.
 * - DEPARTMENT courses: only from the programme's department
 * - SCHOOL courses: from any department in the same school
 * - INSTITUTIONAL courses: available to all programmes
 */
export async function getAvailableMasterCourses(
  programmeId: string,
): Promise<
  { id: string; code: string; title: string; ownership: string; type: string }[]
> {
  // Get programme's department and school
  const programme = await prisma.programme.findUnique({
    where: { id: programmeId },
    include: {
      department: {
        include: {
          school: true,
        },
      },
    },
  });

  if (!programme) {
    throw new Error("Programme not found");
  }

  const departmentId = programme.departmentId;
  const schoolId = programme.department.schoolId;

  // Find all applicable courses
  const courses = await prisma.masterCourse.findMany({
    where: {
      OR: [
        // Department-owned courses from this department
        { ownership: "DEPARTMENT", ownerDeptId: departmentId },
        // School-owned courses from this school
        { ownership: "SCHOOL", ownerSchoolId: schoolId },
        // Institutional courses (available to all)
        { ownership: "INSTITUTIONAL" },
      ],
    },
    select: {
      id: true,
      code: true,
      title: true,
      ownership: true,
      type: true,
    },
    orderBy: [{ code: "asc" }],
  });

  return courses;
}

/**
 * Check if a course can be borrowed by a programme.
 * Validates ownership rules and prerequisite availability.
 */
export async function canBorrowCourse(
  masterCourseId: string,
  programmeId: string,
): Promise<{ canBorrow: boolean; reason?: string }> {
  const availableCourses = await getAvailableMasterCourses(programmeId);
  const isAvailable = availableCourses.some((c) => c.id === masterCourseId);

  if (!isAvailable) {
    return {
      canBorrow: false,
      reason:
        "Course is not available to this programme based on ownership rules",
    };
  }

  // Check prerequisites
  const masterCourse = await prisma.masterCourse.findUnique({
    where: { id: masterCourseId },
    include: {
      prerequisites: {
        select: { id: true, code: true },
      },
    },
  });

  if (masterCourse?.prerequisites && masterCourse.prerequisites.length > 0) {
    // Check if all prerequisites are linked to the programme
    const programmeCourses = await prisma.programmeCourse.findMany({
      where: { programmeId },
      select: { courseId: true },
    });

    const linkedCourseIds = programmeCourses.map((pc) => pc.courseId);
    const missingPrereqs = masterCourse.prerequisites.filter(
      (p) => !linkedCourseIds.includes(p.id),
    );

    if (missingPrereqs.length > 0) {
      return {
        canBorrow: false,
        reason: `Missing prerequisites: ${missingPrereqs.map((p) => p.code).join(", ")}`,
      };
    }
  }

  return { canBorrow: true };
}

/**
 * Link a master course to a programme, creating the ProgrammeCourse record.
 */
export async function linkCourseToprogramme(
  masterCourseId: string,
  programmeId: string,
  isCore: boolean = false,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { canBorrow, reason } = await canBorrowCourse(
      masterCourseId,
      programmeId,
    );

    if (!canBorrow) {
      return { success: false, error: reason };
    }

    // Check if already linked
    const existing = await prisma.programmeCourse.findFirst({
      where: { courseId: masterCourseId, programmeId },
    });

    if (existing) {
      return {
        success: false,
        error: "Course already linked to this programme",
      };
    }

    await prisma.programmeCourse.create({
      data: {
        courseId: masterCourseId,
        programmeId,
        isCore,
      },
    });

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
