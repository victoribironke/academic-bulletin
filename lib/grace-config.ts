import type { UserRole } from "@prisma/client";

/** GRACE compliance is an institutional submission requirement. */
export const GRACE_SUBMISSION_REQUIRED = true;

/**
 * Whether DAP may exempt a course from the GRACE gate (task F4). Off since
 * December 2, 2026 (DAP): every course description and the philosophy pass
 * GRACE before a Head can submit, with no exemptions. Exemptions recorded
 * earlier stay on file but no longer count.
 */
export const GRACE_EXEMPTIONS_ALLOWED = false;

/**
 * Who may approve a bulletin on although some of its GRACE results haven't
 * passed for the text as it stands (lib/submissions/grace-gate.ts). Every
 * override needs a written reason and is kept in the workflow ledger with the
 * results it covered. Default: Super Admin only, pending the University's
 * sign-off; change the list here and push.
 */
export const GRACE_OVERRIDE_ROLES: readonly UserRole[] = ["SUPER_ADMIN"];

/** Length of the reason an override must give, in characters. */
export const GRACE_OVERRIDE_REASON_LENGTH = { min: 20, max: 500 } as const;

/** What GRACE looks for in a course description, said the same way to Heads and lecturers before the first check. */
export const GRACE_COURSE_TEXT_NEEDS =
  "at least 150 words, with each of its five pillars in the writing: Global Relevance, Research Focus, Adventist Rooted, Competent Community and Entrepreneurship.";
