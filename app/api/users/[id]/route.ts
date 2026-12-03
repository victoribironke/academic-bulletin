import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getApiUser, requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { requireDeleteConfirmation } from "@/lib/archive";
import { isPrivilegedRole, isUniversityEmail, UNIVERSITY_DOMAIN } from "@/lib/sign-in-access";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/users/[id] - Get a single user
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        schoolId: true,
        departmentId: true,
        school: {
          select: { id: true, name: true, code: true },
        },
        department: {
          select: { id: true, name: true, code: true },
        },
        programmeAssignments: {
          select: {
            programme: {
              select: { id: true, name: true, code: true, departmentId: true },
            },
          },
          orderBy: { programme: { name: "asc" } },
        },
      },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const { programmeAssignments, ...profile } = user;
    return NextResponse.json({
      ...profile,
      programmeIds: programmeAssignments.map(
        (assignment) => assignment.programme.id,
      ),
      programmes: programmeAssignments.map(
        (assignment) => assignment.programme,
      ),
    });
  } catch (error) {
    console.error("Failed to fetch user:", error);
    return NextResponse.json(
      { error: couldNot("load user") },
      { status: 500 }
    );
  }
}

// Role tier hierarchy: higher number = higher privilege
const ROLE_TIERS: Record<string, number> = {
  LECTURER: 0,
  COMMITTEE_MEMBER: 0,
  // D8 and D10: Babcock Press and the Registry act on the whole bulletin only.
  PRESS: 0,
  REGISTRY: 0,
  PROGRAMME_COORDINATOR: 1,
  HOD: 2,
  DEAN: 3,
  ADMIN: 4,
  SUPER_ADMIN: 5,
};

function getRoleTier(role: string): number {
  return ROLE_TIERS[role] ?? 0;
}

// PATCH /api/users/[id] - Update a user (name, role, unit, active status)
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { role, isActive, schoolId, departmentId, programmeIds } = body;

    // Names: trimmed only, so spellings like "McDonald" or "O'Neil" are kept.
    const names: { firstName?: string; lastName?: string } = {};
    for (const field of ["firstName", "lastName"] as const) {
      if (body[field] === undefined) continue;
      const value = typeof body[field] === "string" ? body[field].trim() : "";
      if (!value || value.length > 80) {
        return NextResponse.json(
          { error: `${field === "firstName" ? "First" : "Last"} name is required (up to 80 characters).` },
          { status: 400 },
        );
      }
      names[field] = value;
    }
    const onlyNames =
      role === undefined &&
      isActive === undefined &&
      schoolId === undefined &&
      departmentId === undefined &&
      programmeIds === undefined;

    if (role !== undefined && !(role in ROLE_TIERS)) {
      return NextResponse.json(
        { error: "Invalid system role." },
        { status: 400 },
      );
    }
    if (isActive !== undefined && typeof isActive !== "boolean") {
      return NextResponse.json(
        { error: "isActive must be a boolean." },
        { status: 400 },
      );
    }
    if (
      programmeIds !== undefined &&
      (!Array.isArray(programmeIds) ||
        programmeIds.some((id) => typeof id !== "string"))
    ) {
      return NextResponse.json(
        { error: "programmeIds must be a list of programme IDs." },
        { status: 400 },
      );
    }

    // 1. Get the requesting user from the session (an admin needs this
    // sign-in's authenticator code checked).
    const sessionUserId = (await getApiUser({ includeInactive: true }))?.id;

    if (!sessionUserId) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const requestingUser = await prisma.user.findUnique({
      where: { id: sessionUserId },
    });

    // Refused account changes are logged too, so an attempt to raise a role
    // or reactivate an account leaves a trail even though it failed.
    const refuse = async (message: string) => {
      await recordActivity({
        actorId: requestingUser?.id ?? null,
        action: "USER_UPDATE_REFUSED",
        entityType: "USER",
        entityId: id,
        description: `Refused an account change: ${message}`,
        metadata: {
          attempted: { role, isActive, schoolId, departmentId, programmeIds, ...names },
        },
      });
      return NextResponse.json({ error: message }, { status: 403 });
    };

    // Anyone may correct their own name; everything else needs an admin.
    const isOwnNameChange = requestingUser?.id === id && onlyNames;

    if (
      !requestingUser ||
      !requestingUser.isActive ||
      (!isOwnNameChange && getRoleTier(requestingUser.role) < getRoleTier("ADMIN"))
    ) {
      return refuse("Unauthorized: Only Admins can modify users.");
    }

    // December 2, 2026 (replaces decision 3's split): every change to
    // someone else's record on People and access is the Super
    // Administrator's. Academic Planning's officers keep a read-only list.
    if (!isOwnNameChange && requestingUser.role !== "SUPER_ADMIN") {
      return refuse("Only the Super Administrator changes people's records on People and access.");
    }

    // 2. Get the target user to check their current tier
    const targetUser = await prisma.user.findUnique({
      where: { id },
    });

    if (!targetUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const requestorTier = getRoleTier(requestingUser.role);
    const targetTier = getRoleTier(targetUser.role);

    // 3. Cannot modify users of equal or higher tier (unless you're SUPER_ADMIN)
    if (
      !isOwnNameChange &&
      requestorTier <= targetTier &&
      requestingUser.role !== "SUPER_ADMIN"
    ) {
      return refuse("You cannot modify a user with an equal or higher role.");
    }

    // 4. Only SUPER_ADMIN can assign SUPER_ADMIN role
    if (role === "SUPER_ADMIN" && requestingUser.role !== "SUPER_ADMIN") {
      return refuse("Only Super Administrators can assign the Super Admin role.");
    }

    // Admin roles belong to university accounts only.
    if (role !== undefined && isPrivilegedRole(role) && !isUniversityEmail(targetUser.email)) {
      return refuse(
        `Academic Planning Admin and Super Administrator accounts must use a ${UNIVERSITY_DOMAIN} email address.`,
      );
    }

    // 5. Only SUPER_ADMIN can toggle active status
    if (isActive !== undefined && requestingUser.role !== "SUPER_ADMIN") {
      return refuse("Only Super Administrators can activate or deactivate accounts.");
    }

    // 6. Prevent self-demotion for safety
    if (requestingUser.id === id && role && getRoleTier(role) < requestorTier) {
      return refuse("You cannot demote yourself.");
    }

    if (requestingUser.id === id && isActive === false) {
      return refuse("You cannot deactivate your own account.");
    }

    const nextRole = role ?? targetUser.role;
    let nextSchoolId = schoolId !== undefined ? schoolId : targetUser.schoolId;
    const nextDepartmentId =
      departmentId !== undefined ? departmentId : targetUser.departmentId;

    if (["PROGRAMME_COORDINATOR", "HOD"].includes(nextRole) && !nextDepartmentId) {
      return NextResponse.json(
        {
          error:
            nextRole === "PROGRAMME_COORDINATOR"
              ? "A Programme Coordinator must be assigned to a department."
              : "A Head of Department must be assigned to a department.",
        },
        { status: 400 },
      );
    }
    if (nextRole === "DEAN" && !nextSchoolId) {
      return NextResponse.json(
        { error: "A Dean must be assigned to a school." },
        { status: 400 },
      );
    }
    if (nextDepartmentId) {
      const department = await prisma.department.findUnique({
        where: { id: nextDepartmentId },
        select: { schoolId: true },
      });
      // When no school was sent, the department decides it. Older accounts
      // often have a department saved without a school.
      if (department && schoolId === undefined) {
        nextSchoolId = department.schoolId;
      }
      if (!department || department.schoolId !== nextSchoolId) {
        return NextResponse.json(
          {
            error:
              "The selected department does not belong to the selected school.",
          },
          { status: 400 },
        );
      }
    }

    // DAP, December 3, 2026: one active Head per department and one active
    // Dean per school. Checked when a change would make this account one.
    const nextActive = isActive ?? targetUser.isActive;
    const officeChanged =
      role !== undefined || departmentId !== undefined || schoolId !== undefined || (isActive === true && !targetUser.isActive);
    if (nextActive && officeChanged && (nextRole === "HOD" || nextRole === "DEAN")) {
      const holder = await prisma.user.findFirst({
        where: {
          id: { not: id },
          isActive: true,
          role: nextRole,
          ...(nextRole === "HOD" ? { departmentId: nextDepartmentId } : { schoolId: nextSchoolId }),
        },
        select: { firstName: true, lastName: true, department: { select: { name: true } }, school: { select: { name: true } } },
      });
      if (holder) {
        const office = nextRole === "HOD" ? `${holder.department?.name ?? "This department"} already has an active Head of Department` : `${holder.school?.name ?? "This school"} already has an active Dean`;
        return NextResponse.json(
          { error: `${office}, ${holder.firstName} ${holder.lastName}. Change that account's role or deactivate it first.`, code: "OFFICE_HELD" },
          { status: 409 },
        );
      }
    }

    const nextProgrammeIds =
      nextRole === "PROGRAMME_COORDINATOR"
        ? Array.from(
            new Set(
              (programmeIds ??
                (
                  await prisma.userProgramme.findMany({
                    where: { userId: id },
                    select: { programmeId: true },
                  })
                ).map((assignment) => assignment.programmeId)) as string[],
            ),
          )
        : [];
    if (nextRole === "PROGRAMME_COORDINATOR") {
      if (nextProgrammeIds.length === 0) {
        return NextResponse.json(
          { error: "Assign at least one programme to this coordinator." },
          { status: 400 },
        );
      }
      const matchingProgrammes = await prisma.programme.count({
        where: {
          id: { in: nextProgrammeIds },
          departmentId: nextDepartmentId!,
        },
      });
      if (matchingProgrammes !== nextProgrammeIds.length) {
        return NextResponse.json(
          {
            error:
              "Every selected programme must belong to the selected department.",
          },
          { status: 400 },
        );
      }
    }

    const user = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          ...(role !== undefined && { role }),
          ...(isActive !== undefined && { isActive }),
          ...(nextSchoolId !== targetUser.schoolId && { schoolId: nextSchoolId }),
          ...(departmentId !== undefined && { departmentId }),
          ...names,
        },
      });

      if (
        role !== undefined ||
        programmeIds !== undefined ||
        departmentId !== undefined
      ) {
        await tx.userProgramme.deleteMany({ where: { userId: id } });
        if (nextRole === "PROGRAMME_COORDINATOR") {
          await tx.userProgramme.createMany({
            data: nextProgrammeIds.map((programmeId) => ({
              userId: id,
              programmeId,
            })),
          });
        }
      }

      const action =
        isActive === false
          ? "USER_DEACTIVATED"
          : isActive === true
            ? "USER_ACTIVATED"
            : "USER_UPDATED";
      await recordActivity(
        {
          actorId: requestingUser.id,
          action,
          entityType: "USER",
          entityId: id,
          description: `${requestingUser.firstName} ${requestingUser.lastName} updated ${targetUser.firstName} ${targetUser.lastName}'s account.`,
          metadata: {
            role: nextRole,
            isActive: isActive ?? targetUser.isActive,
            programmeIds: nextProgrammeIds,
          },
        },
        tx,
      );

      return tx.user.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          isActive: true,
          schoolId: true,
          departmentId: true,
          school: {
            select: { id: true, name: true, code: true },
          },
          department: {
            select: { id: true, name: true, code: true },
          },
          programmeAssignments: {
            select: {
              programme: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                  departmentId: true,
                },
              },
            },
            orderBy: { programme: { name: "asc" } },
          },
        },
      });
    });

    const { programmeAssignments, ...profile } = user;
    return NextResponse.json({
      ...profile,
      programmeIds: programmeAssignments.map(
        (assignment) => assignment.programme.id,
      ),
      programmes: programmeAssignments.map(
        (assignment) => assignment.programme,
      ),
    });
  } catch (error: unknown) {
    console.error("Failed to update user:", error);

    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2025"
    ) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json(
      { error: couldNot("update user") },
      { status: 500 }
    );
  }
}


// DELETE /api/users/[id] - Permanently remove a user (Super Admins only).
// Users with review history can't be deleted; deactivate them instead so the
// audit trail of who submitted, reviewed and commented stays intact.
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    if (auth.user.id === id) {
      return NextResponse.json(
        { error: "You cannot delete your own account." },
        { status: 403 },
      );
    }

    const target = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        _count: {
          select: {
            submissions: true,
            phaseTransitions: true,
            comments: true,
            reviewCycles: true,
            activities: true,
          },
        },
      },
    });
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const history = Object.values(target._count).reduce((a, b) => a + b, 0);
    if (history > 0) {
      return NextResponse.json(
        {
          error:
            "This person has review history (submissions, decisions or comments), so they can't be deleted. Deactivate them instead.",
        },
        { status: 409 },
      );
    }

    // Deleting an account is permanent, so its email is typed to confirm.
    const unconfirmed = await requireDeleteConfirmation(request, "user");
    if (unconfirmed) return unconfirmed;

    await prisma.$transaction(async (tx) => {
      await recordActivity(
        {
          actorId: auth.user.id,
          action: "USER_DELETED",
          entityType: "USER",
          entityId: id,
          description: "Permanently deleted an unused user account.",
        },
        tx,
      );
      await tx.user.delete({ where: { id } });
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to delete user:", error);
    return NextResponse.json({ error: couldNot("delete user") }, { status: 500 });
  }
}
