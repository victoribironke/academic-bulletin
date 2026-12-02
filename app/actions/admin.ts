"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { randomUUID } from "node:crypto";
import { getApiUser } from "@/lib/api-auth";
import { sendAccessGrantedEmail } from "@/lib/email/notifications";
import { recordActivity } from "@/lib/activity-log";
import { isPrivilegedRole, isUniversityEmail, UNIVERSITY_DOMAIN } from "@/lib/sign-in-access";

const USER_ROLES = [
  "PROGRAMME_COORDINATOR",
  "HOD",
  "DEAN",
  "ADMIN",
  "SUPER_ADMIN",
  // D8 and D10: they work on the whole bulletin, not in any unit.
  "PRESS",
  "REGISTRY",
] as const;

export async function adminCreateUser(prevState: any, formData: FormData) {
  // 1. Verify Requesting User's Permissions
  // An admin counts only once this sign-in's authenticator code is checked.
  const currentUserId = (await getApiUser())?.id;
  if (!currentUserId) {
    return {
      error: "Authentication required. Please refresh the page and sign in again.",
    };
  }

  const requestingUser = await prisma.user.findUnique({
    where: { id: currentUserId },
  });

  if (
    !requestingUser ||
    !requestingUser.isActive ||
    // Site restructure, Stage 2 (December 2, 2026; decision 3): only the Super Administrator adds people.
    requestingUser.role !== "SUPER_ADMIN"
  ) {
    console.error("adminCreateUser: Unauthorized user attempted creation:", {
      id: currentUserId,
      role: requestingUser?.role,
    });
    return { error: "Only the Super Administrator adds people." };
  }

  // 2. Validate Form Data
  const firstName = formData.get("firstName") as string;
  const lastName = formData.get("lastName") as string;
  const email = (formData.get("email") as string)?.trim().toLowerCase();
  const rawRole = formData.get("role") as string;
  let schoolId = formData.get("schoolId") as string | null;
  let departmentId = formData.get("departmentId") as string | null;
  const programmeIds = Array.from(
    new Set(
      formData
        .getAll("programmeIds")
        .map(String)
        .filter(Boolean),
    ),
  );

  if (schoolId === "none") schoolId = null;
  if (departmentId === "none") departmentId = null;

  if (!firstName?.trim() || !lastName?.trim() || !email || !rawRole) {
    return {
      error: "First Name, Last Name, Email, and Role are required.",
    };
  }

  if (!USER_ROLES.includes(rawRole as (typeof USER_ROLES)[number])) {
    return { error: "Invalid system role." };
  }
  const role = rawRole as (typeof USER_ROLES)[number];

  // Only SUPER_ADMINs can create other SUPER_ADMINs
  if (role === "SUPER_ADMIN" && requestingUser.role !== "SUPER_ADMIN") {
    return {
      error: "Only Super Administrators can create other Super Administrators.",
    };
  }

  // Admin roles belong to university accounts only.
  if (isPrivilegedRole(role) && !isUniversityEmail(email)) {
    return {
      error: `Academic Planning Admin and Super Administrator accounts must use a ${UNIVERSITY_DOMAIN} email address.`,
    };
  }


  if (["PROGRAMME_COORDINATOR", "HOD"].includes(role) && !departmentId) {
    return {
      error:
        role === "PROGRAMME_COORDINATOR"
          ? "A Programme Coordinator must be assigned to a department."
          : "A Head of Department must be assigned to a department.",
    };
  }
  if (role === "PROGRAMME_COORDINATOR" && programmeIds.length === 0) {
    return { error: "Assign at least one programme to this coordinator." };
  }
  if (role === "DEAN" && !schoolId) {
    return { error: "A Dean must be assigned to a school." };
  }
  if ((role === "PRESS" || role === "REGISTRY") && !isUniversityEmail(email)) {
    return { error: `Babcock Press accounts use a ${UNIVERSITY_DOMAIN} address.` };
  }
  if (role === "ADMIN" || role === "SUPER_ADMIN" || role === "PRESS" || role === "REGISTRY") {
    schoolId = null;
    departmentId = null;
  } else if (role === "DEAN") {
    departmentId = null;
  }

  if (departmentId) {
    const department = await prisma.department.findUnique({
      where: { id: departmentId },
      select: { schoolId: true },
    });
    if (!department || department.schoolId !== schoolId) {
      return {
        error: "The selected department does not belong to the selected school.",
      };
    }
  }
  if (role === "PROGRAMME_COORDINATOR") {
    const matchingProgrammes = await prisma.programme.count({
      where: { id: { in: programmeIds }, departmentId: departmentId! },
    });
    if (matchingProgrammes !== programmeIds.length) {
      return {
        error: "Every selected programme must belong to the selected department.",
      };
    }
  }

  try {
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return { error: "A user with this email address already exists." };
    }

    // No separate sign-in account: when this person signs in with a Google
    // account using the same email, they are matched to this record.
    const userId = randomUUID();

    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: userId,
          email,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          role,
          schoolId: schoolId || null,
          departmentId: departmentId || null,
          ...(role === "PROGRAMME_COORDINATOR" && {
            programmeAssignments: {
              create: programmeIds.map((programmeId) => ({ programmeId })),
            },
          }),
        },
      });
      await recordActivity(
        {
          actorId: requestingUser.id,
          action: "USER_CREATED",
          entityType: "USER",
          entityId: userId,
          description: `Created ${firstName.trim()} ${lastName.trim()}'s ${role.toLowerCase().replaceAll("_", " ")} account.`,
          metadata: { email, role, programmeIds },
        },
        tx,
      );
    });

    const emailSent = await sendAccessGrantedEmail({
      to: email,
      firstName: firstName.trim(),
      role,
    });

    revalidatePath("/users");
    return {
      success: true as const,
      email,
      emailSent,
      // A personal account can't sign in until a Super Admin grants an exception.
      needsSignInException: !isUniversityEmail(email),
    };
  } catch (error) {
    console.error("Admin user creation failed:", error);
    return { error: "An unexpected error occurred during user creation." };
  }
}
