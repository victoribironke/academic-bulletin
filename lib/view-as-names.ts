/**
 * "View as" (DAP, December 2, 2026): the names the proxy, the server and the
 * page share. Kept apart from lib/view-as.ts so the proxy loads nothing else.
 */

/** The signed, http-only cookie that says whom the Super Administrator is viewing as. */
export const VIEW_AS_COOKIE = "abrs_view_as";

/**
 * Set by the proxy on every request made while viewing as someone (and
 * stripped from every other request, so no one can send it themselves). The
 * database refuses writes on a request that carries it.
 */
export const VIEW_AS_HEADER = "x-abrs-view-as";

/** The one route that may change something while viewing: switching person or stopping. */
export const VIEW_AS_ROUTE = "/api/view-as";

/** A view ends by itself after this long. */
export const VIEW_AS_HOURS = 2;

export const VIEW_AS_READ_ONLY_MESSAGE =
  "You're viewing the site as someone else, so nothing can be changed. Stop viewing to make changes.";

const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * What the proxy does with a request while a view cookie is present:
 * "refuse" an API request that would change something, "mark" any other so
 * the database refuses writes, or "pass" it untouched. Switching person or
 * stopping, signing in and out, and the Super Administrator's own
 * authenticator code always pass.
 */
export function viewAsGate(input: { method: string; pathname: string; hasCookie: boolean }): "refuse" | "mark" | "pass" {
  const { method, pathname, hasCookie } = input;
  if (!hasCookie) return "pass";
  if (
    pathname === VIEW_AS_ROUTE ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/api/mfa/") ||
    pathname.startsWith("/login") ||
    pathname === "/verify"
  ) {
    return "pass";
  }
  if (pathname.startsWith("/api") && !READ_METHODS.has(method.toUpperCase())) return "refuse";
  return "mark";
}
