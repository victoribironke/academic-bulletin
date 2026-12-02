// Types for the user context
import { UserRole } from "@prisma/client";

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  isActive: boolean;
  schoolId: string | null;
  departmentId: string | null;
  programmeIds: string[];
  /** Included by /api/users/me. */
  school?: { id: string; name: string; code: string } | null;
  department?: { id: string; name: string; code: string } | null;
  /**
   * "View as" (lib/view-as.ts): set while the Super Administrator views the
   * site as this person; who is looking, and when the view ends.
   */
  viewAs?: { by: { id: string; firstName: string; lastName: string }; expiresAt: string };
}

export type Permission =
  | "view:dashboard"
  | "view:submissions"
  | "create:submission"
  | "edit:submission"
  | "comment:submission" // New: Deans can only comment
  | "review:submission"
  | "approve:submission"
  | "reject:submission"
  | "view:schools"
  | "manage:schools"
  | "view:departments"
  | "manage:departments"
  | "view:programmes"
  | "manage:programmes"
  | "view:users"
  | "manage:users"
  | "view:staff"
  | "manage:staff"
  | "manage:cycles"
  | "view:audit"
  | "admin:all";

// Role-based permission mapping
const rolePermissions: Record<UserRole, Permission[]> = {
  // G2: a lecturer works only in My courses (their own API checks each course).
  LECTURER: [],
  // G2: a committee member reads and comments on the programmes named for them.
  COMMITTEE_MEMBER: ["view:dashboard", "view:submissions", "comment:submission"],
  // D8 and D10: Babcock Press and the Registry work only on the Bulletin
  // Edition page (whole-bulletin Phases 6 to 10); never on programmes.
  PRESS: [],
  REGISTRY: [],
  PROGRAMME_COORDINATOR: [
    "view:dashboard",
    "view:submissions",
    "edit:submission",
    "comment:submission",
    "review:submission",
    "view:staff",
    "manage:staff",
  ],
  HOD: [
    "view:dashboard",
    "view:submissions",
    "edit:submission",
    "comment:submission",
    "review:submission",
    "view:staff",
    "manage:staff",
  ],
  DEAN: [
    // Dean can view, edit, and comment on submissions within their school
    "view:dashboard",
    "view:submissions",
    "edit:submission",
    "comment:submission",
    "view:staff",
  ],
  ADMIN: [
    // A DAP officer views, comments, reviews, returns and approves; NOT
    // create/edit/delete submissions. Since the site restructure (Stage 2,
    // December 2, 2026), schools, departments, programmes, review cycles and
    // the activity log are the Super Administrator's; on Users an officer
    // resends invitations and corrects names only.
    "view:dashboard",
    "view:submissions",
    "comment:submission",
    "review:submission",
    "reject:submission",
    "approve:submission",
    "view:schools",
    "view:departments",
    "view:programmes",
    "view:users",
    "manage:users",
    "view:staff",
    "manage:staff",
  ],
  SUPER_ADMIN: [
    // Super Admin has all permissions
    "view:dashboard",
    "view:submissions",
    "create:submission",
    "edit:submission",
    "comment:submission",
    "review:submission",
    "approve:submission",
    "view:schools",
    "manage:schools",
    "view:departments",
    "manage:departments",
    "view:programmes",
    "manage:programmes",
    "view:users",
    "manage:users",
    "view:staff",
    "manage:staff",
    "manage:cycles",
    "view:audit",
    "admin:all",
  ],
};

/**
 * Check if a user has a specific permission
 */
export function hasPermission(
  user: User | null,
  permission: Permission,
): boolean {
  if (!user || !user.isActive) return false;
  const permissions = rolePermissions[user.role];
  return permissions.includes(permission) || permissions.includes("admin:all");
}

/**
 * Check if a user has any of the specified permissions
 */
export function hasAnyPermission(
  user: User | null,
  permissions: Permission[],
): boolean {
  return permissions.some((permission) => hasPermission(user, permission));
}

/**
 * Get display name for a role
 */
export function getRoleDisplayName(role: UserRole): string {
  const names: Record<UserRole, string> = {
    PROGRAMME_COORDINATOR: "Programme Coordinator",
    LECTURER: "Lecturer",
    COMMITTEE_MEMBER: "Committee Member",
    PRESS: "Babcock Press",
    REGISTRY: "Registry",
    HOD: "Head of Department",
    DEAN: "Dean",
    ADMIN: "Academic Planning Admin",
    SUPER_ADMIN: "Super Administrator",
  };
  return names[role];
}
