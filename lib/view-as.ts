/**
 * "View as" (DAP, December 2, 2026): the Super Administrator sees the site
 * exactly as another person sees it (menus, Home, programmes, every page), to
 * understand a complaint or plan a change. It is read-only from end to end:
 *
 * - the proxy refuses every API request that would change something, except
 *   switching person or stopping (lib/view-as-names.ts, proxy.ts);
 * - the database refuses writes on any request made while viewing
 *   (lib/prisma.ts), so a page that writes as it loads can't act in the
 *   person's name either;
 * - side effects of reading, such as a Dean's first look ending a
 *   department's recall, are skipped.
 *
 * The cookie is signed with the site's own secret and names both people, so it
 * works only for the Super Administrator who started it, and it ends after
 * two hours. Every start, switch and stop is in the Activity Log. Other Super
 * Administrators can't be viewed.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { VIEW_AS_COOKIE, VIEW_AS_HEADER, VIEW_AS_HOURS, VIEW_AS_READ_ONLY_MESSAGE } from "@/lib/view-as-names";

export type ViewAsToken = { by: string; as: string; exp: number };

/** Thrown by the database guard when a request made while viewing tries to write. */
export class ViewAsReadOnlyError extends Error {
  readonly code = "VIEW_AS_READ_ONLY";
  constructor() {
    super(VIEW_AS_READ_ONLY_MESSAGE);
    this.name = "ViewAsReadOnlyError";
  }
}

function secret(): string | null {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || null;
}

function mac(payload: string, key: string): string {
  return createHmac("sha256", key).update(`view-as:${payload}`).digest("base64url");
}

/** The cookie value for a view that starts now; null when the site has no secret. */
export function signViewAs(by: string, as: string, now = Date.now()): { value: string; expires: Date } | null {
  const key = secret();
  if (!key) return null;
  const expires = new Date(now + VIEW_AS_HOURS * 60 * 60_000);
  const payload = Buffer.from(JSON.stringify({ by, as, exp: expires.getTime() } satisfies ViewAsToken)).toString("base64url");
  return { value: `${payload}.${mac(payload, key)}`, expires };
}

/** The view a cookie value describes, or null when it is forged, damaged or over. */
export function readViewAs(value: string | null | undefined, now = Date.now()): ViewAsToken | null {
  const key = secret();
  if (!key || !value) return null;
  const [payload, signature, extra] = value.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(payload, key));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const token = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<ViewAsToken>;
    if (typeof token.by !== "string" || typeof token.as !== "string" || typeof token.exp !== "number") return null;
    if (token.exp <= now) return null;
    return { by: token.by, as: token.as, exp: token.exp };
  } catch {
    return null;
  }
}

/** The view in this request's cookie, if any (null outside a request). */
export async function currentViewAs(): Promise<{ raw: string | null; token: ViewAsToken | null }> {
  try {
    const { cookies } = await import("next/headers");
    const raw = (await cookies()).get(VIEW_AS_COOKIE)?.value ?? null;
    return { raw, token: readViewAs(raw) };
  } catch {
    return { raw: null, token: null };
  }
}

/** Removes a view cookie that no longer works; quietly does nothing where cookies can't be set. */
export async function clearViewAsCookie(): Promise<void> {
  try {
    const { cookies } = await import("next/headers");
    (await cookies()).delete(VIEW_AS_COOKIE);
  } catch {
    // A server component can't change cookies; the next API request will.
  }
}

/** True on a request made while viewing as someone: the database refuses writes. */
export async function isViewAsRequest(): Promise<boolean> {
  try {
    const { headers } = await import("next/headers");
    return (await headers()).get(VIEW_AS_HEADER) === "1";
  } catch {
    // Scripts, scheduled jobs and tests run outside a request.
    return false;
  }
}
