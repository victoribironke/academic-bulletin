import { NextResponse } from "next/server";
import { getSessionAccess } from "@/auth";
import prisma from "@/lib/prisma";
import { currentVerification, mfaRequiredFor } from "@/lib/mfa/policy";
import { canEditSubmissionAtStage } from "@/lib/submissions/workflow";
import { isNamedPhaseOwner, loadPhaseOwners } from "@/lib/submissions/phase-owners";
import { ARCHIVED_DRAFT_MESSAGE, isSubmissionArchived } from "@/lib/cycles/archive";
import type { UserRole } from "@prisma/client";
import { NOT_SIGNED_IN, NO_ACCESS } from "@/lib/messages";
import { clearViewAsCookie, currentViewAs } from "@/lib/view-as";

export interface ApiUser {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  departmentId: string | null;
  schoolId: string | null;
  programmeIds: string[];
  /** "View as": set while the Super Administrator views the site as this person; their own id. */
  viewAsBy?: string;
}

type AuthGate =
  | { ok: true; user: ApiUser }
  | { ok: false; response: NextResponse };

/** The response for an admin whose sign-in still needs an authenticator code. */
export const MFA_REQUIRED_RESPONSE = {
  error: "Enter the code from your authenticator app to continue.",
  code: "MFA_REQUIRED",
} as const;

/** How often "last active" is written for someone using the site. */
const LAST_ACTIVE_EVERY_MS = 15 * 60_000;

type ApiUserLookup =
  | { user: ApiUser }
  | { user: null; reason: "signed_out" | "mfa_required" };

/**
 * The signed-in user, from the database. An Academic Planning Admin or Super
 * Admin counts as signed in only once this sign-in has a valid two-step
 * check on record, so promoting someone, or a Super Admin resetting their
 * authenticator, takes effect on the very next request.
 */
/**
 * "View as" (lib/view-as.ts): whom the signed-in Super Administrator is
 * viewing the site as, or null. A cookie that is forged, over, started by
 * someone else or names a person who can't be viewed is removed.
 */
export async function resolveViewAs(real: { id: string; role: UserRole }): Promise<{ targetId: string; expiresAt: Date } | null> {
  const { raw, token } = await currentViewAs();
  if (!raw) return null;
  if (!token || token.by !== real.id || real.role !== "SUPER_ADMIN" || token.as === real.id) {
    await clearViewAsCookie();
    return null;
  }
  const target = await prisma.user.findUnique({ where: { id: token.as }, select: { isActive: true, role: true } });
  if (!target || !target.isActive || target.role === "SUPER_ADMIN") {
    await clearViewAsCookie();
    return null;
  }
  return { targetId: token.as, expiresAt: new Date(token.exp) };
}

const API_USER_SELECT = {
  id: true,
  email: true,
  role: true,
  isActive: true,
  departmentId: true,
  schoolId: true,
  programmeAssignments: { select: { programmeId: true } },
} as const;

export async function lookupApiUser(options?: {
  includeInactive?: boolean;
  /** The person actually signed in, even while they view the site as someone else. */
  ignoreViewAs?: boolean;
}): Promise<ApiUserLookup> {
  try {
    const access = await getSessionAccess();
    if (!access) return { user: null, reason: "signed_out" };
    if (access.mfa === "pending") return { user: null, reason: "mfa_required" };

    const dbUser = await prisma.user.findUnique({
      where: { id: access.userId },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        departmentId: true,
        schoolId: true,
        programmeAssignments: {
          select: { programmeId: true },
        },
        mfaVerifications: currentVerification(access.sessionId),
        lastActiveAt: true,
      },
    });

    if (!dbUser || (!dbUser.isActive && !options?.includeInactive)) {
      return { user: null, reason: "signed_out" };
    }
    const { programmeAssignments, mfaVerifications, lastActiveAt, ...profile } = dbUser;
    if (mfaRequiredFor(profile.role) && mfaVerifications.length === 0) {
      return { user: null, reason: "mfa_required" };
    }
    const view = options?.ignoreViewAs ? null : await resolveViewAs(profile);
    if (view) {
      // Seen exactly as that person: their role, unit and programmes. Their
      // "last active" is left alone, since they aren't here.
      const target = await prisma.user.findUnique({ where: { id: view.targetId }, select: API_USER_SELECT });
      if (target) {
        const { programmeAssignments: assigned, ...targetProfile } = target;
        return { user: { ...targetProfile, programmeIds: assigned.map((row) => row.programmeId), viewAsBy: profile.id } };
      }
    }
    // D3: last active, written at most every 15 minutes and never in the way.
    if (!view && (!lastActiveAt || Date.now() - lastActiveAt.getTime() > LAST_ACTIVE_EVERY_MS)) {
      void prisma.user
        .update({ where: { id: profile.id }, data: { lastActiveAt: new Date() } })
        .catch((error) => console.error("Couldn't record activity time:", error));
    }

    return {
      user: {
        ...profile,
        programmeIds: programmeAssignments.map(
          (assignment) => assignment.programmeId,
        ),
      },
    };
  } catch {
    return { user: null, reason: "signed_out" };
  }
}

export async function getApiUser(options?: {
  includeInactive?: boolean;
}): Promise<ApiUser | null> {
  return (await lookupApiUser(options)).user;
}

/**
 * G2: roles that see only what a route explicitly lets them see. A lecturer
 * works on the courses given to them; a committee member reads and comments
 * on the programmes named for them. Every other route refuses them, so a
 * route written for the older roles can never show them too much.
 */
export const LIMITED_ROLES: readonly UserRole[] = ["LECTURER", "COMMITTEE_MEMBER", "PRESS", "REGISTRY"];

export async function requireApiUser(
  allowedRoles?: UserRole[],
  options: { limitedRoles?: readonly UserRole[] } = {},
): Promise<AuthGate> {
  const lookup = await lookupApiUser();
  if (!lookup.user) {
    return {
      ok: false,
      response:
        lookup.reason === "mfa_required"
          ? NextResponse.json(MFA_REQUIRED_RESPONSE, { status: 401 })
          : NextResponse.json({ error: NOT_SIGNED_IN }, { status: 401 }),
    };
  }
  const user = lookup.user;

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return {
      ok: false,
      response: NextResponse.json({ error: NO_ACCESS }, { status: 403 }),
    };
  }
  if (
    LIMITED_ROLES.includes(user.role) &&
    !allowedRoles?.includes(user.role) &&
    !options.limitedRoles?.includes(user.role)
  ) {
    return {
      ok: false,
      response: NextResponse.json({ error: NO_ACCESS }, { status: 403 }),
    };
  }

  return { ok: true, user };
}

export function isAdministrator(user: ApiUser): boolean {
  return user.role === "ADMIN" || user.role === "SUPER_ADMIN";
}

export async function canAccessDepartment(
  user: ApiUser,
  departmentId: string,
): Promise<boolean> {
  if (isAdministrator(user)) return true;
  if (
    user.role === "HOD" ||
    user.role === "PROGRAMME_COORDINATOR"
  ) {
    return user.departmentId === departmentId;
  }
  if (user.role !== "DEAN" || !user.schoolId) return false;

  const department = await prisma.department.findUnique({
    where: { id: departmentId },
    select: { schoolId: true },
  });
  return department?.schoolId === user.schoolId;
}

export async function canViewSubmission(
  user: ApiUser,
  submissionId: string,
): Promise<boolean> {
  if (isAdministrator(user)) return true;

  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      currentPhase: true,
      cycle: { select: { archivedAt: true } },
      programme: {
        select: {
          id: true,
          department: { select: { id: true, schoolId: true } },
        },
      },
    },
  });
  if (!submission) return false;
  // Drafts of an archived cycle (task A2) are for Academic Planning only.
  if (submission.cycle?.archivedAt) return false;

  if (user.role === "HOD") {
    if (submission.programme.department.id === user.departmentId) return true;
  } else if (user.role === "PROGRAMME_COORDINATOR" || user.role === "COMMITTEE_MEMBER") {
    // G2: a committee member reads and comments on the programmes named for them.
    const assigned = await prisma.userProgramme.findUnique({
      where: {
        userId_programmeId: {
          userId: user.id,
          programmeId: submission.programme.id,
        },
      },
      select: { id: true },
    });
    if (assigned) return true;
  } else if (user.role === "DEAN") {
    if (submission.programme.department.schoolId === user.schoolId) return true;
  }

  // Someone named as owner of the bulletin's current phase sees every
  // bulletin at that phase, whatever their unit.
  return isNamedPhaseOwner(await loadPhaseOwners(), user.id, submission.currentPhase);
}

/**
 * Read-only access: everything `canViewSubmission` allows, plus HODs reading
 * other departments' bulletins in their own school (the Browse page). Use it
 * only on GET routes; comments, GRACE runs and edits keep `canViewSubmission`.
 */
export async function canReadSubmission(
  user: ApiUser,
  submissionId: string,
): Promise<boolean> {
  if (await canViewSubmission(user, submissionId)) return true;
  if (user.role !== "HOD" || !user.schoolId) return false;

  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      cycle: { select: { archivedAt: true } },
      programme: { select: { department: { select: { schoolId: true } } } },
    },
  });
  if (!submission || submission.cycle?.archivedAt) return false;
  return submission.programme.department.schoolId === user.schoolId;
}

/** Read-only department access, with the same HOD school rule as above. */
export async function canReadDepartment(
  user: ApiUser,
  departmentId: string,
): Promise<boolean> {
  if (await canAccessDepartment(user, departmentId)) return true;
  if (user.role !== "HOD" || !user.schoolId) return false;

  const department = await prisma.department.findUnique({
    where: { id: departmentId },
    select: { schoolId: true },
  });
  return department?.schoolId === user.schoolId;
}

/**
 * Check if the user can write to a submission (content, courses, images, submit draft).
 * Editing follows the phase owners (department at phase 1, Dean at phase 2,
 * Academic Planning from phase 3 unless the phase_owners table says
 * otherwise). Super Admin is the recovery override. Unit/programme scope is
 * still enforced below for owners by role.
 */
export async function canWriteSubmission(
  user: ApiUser,
  submissionId: string,
): Promise<boolean> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      status: true,
      currentPhase: true,
      cycle: { select: { archivedAt: true, completedAt: true } },
      programme: {
        select: {
          id: true,
          department: { select: { id: true, schoolId: true } },
        },
      },
    },
  });

  if (!submission) {
    return false;
  }
  // An archived cycle's drafts are read-only for everyone (task A2).
  if (submission.cycle?.archivedAt) return false;
  // DAP, December 2, 2026: once the Super Administrator declares the cycle
  // complete, its drafts are read-only for everyone.
  if (submission.cycle?.completedAt) return false;

  const owners = await loadPhaseOwners();
  if (
    !canEditSubmissionAtStage({
      role: user.role,
      userId: user.id,
      currentPhase: submission.currentPhase,
      currentStatus: submission.status,
      owners,
    })
  ) return false;

  if (user.role === "SUPER_ADMIN" || user.role === "ADMIN") return true;
  if (isNamedPhaseOwner(owners, user.id, submission.currentPhase)) return true;

  if (user.role === "HOD") {
    return submission.programme.department.id === user.departmentId;
  }

  if (user.role === "PROGRAMME_COORDINATOR") {
    return user.programmeIds.includes(submission.programme.id);
  }

  if (user.role === "DEAN") {
    return submission.programme.department.schoolId === user.schoolId;
  }

  return false;
}

/** Enforce auth for mutating a submission; use in API routes (not GET). */
/** DAP, December 2, 2026: said when a change reaches a draft in a completed cycle. */
export const COMPLETED_CYCLE_MESSAGE =
  "This cycle is complete, so its drafts are read-only. Ask the Super Administrator if something must change.";

export async function requireSubmissionWriteAccess(
  user: ApiUser | null,
  submissionId: string,
  /** N2: the draft sections the change touches, refused outside the flagged ones at Departmental Revision. */
  sections: string[] = [],
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  if (!user) {
    return { ok: false, status: 401, message: NOT_SIGNED_IN };
  }
  const allowed = await canWriteSubmission(user, submissionId);
  if (!allowed) {
    if (await isSubmissionArchived(submissionId)) {
      return { ok: false, status: 409, message: ARCHIVED_DRAFT_MESSAGE };
    }
    const cycle = await prisma.submission.findUnique({ where: { id: submissionId }, select: { cycle: { select: { completedAt: true } } } });
    if (cycle?.cycle?.completedAt) {
      return { ok: false, status: 409, message: COMPLETED_CYCLE_MESSAGE };
    }
    return {
      ok: false,
      status: 403,
      message: "You cannot edit this submission",
    };
  }
  if (sections.length > 0) {
    const { revisionScopeBlock } = await import("@/lib/submissions/revision-scope");
    const blocked = await revisionScopeBlock(submissionId, sections);
    if (blocked) return { ok: false, status: 409, message: blocked };
  }
  return { ok: true };
}
