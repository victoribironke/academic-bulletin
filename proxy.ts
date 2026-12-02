import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { wwwRedirectTarget } from "@/lib/canonical-host";
import { isCrossSiteWrite } from "@/lib/request-origin";
import { VIEW_AS_COOKIE, VIEW_AS_HEADER, VIEW_AS_READ_ONLY_MESSAGE, viewAsGate } from "@/lib/view-as-names";

/**
 * Passes the request on, marked when it is made while the Super
 * Administrator views the site as someone else (lib/view-as.ts), so the
 * database refuses writes. The mark is always set or removed here, so no one
 * can send it themselves.
 */
function forward(headersIn: Headers, viewing: boolean) {
  const headers = new Headers(headersIn);
  if (viewing) headers.set(VIEW_AS_HEADER, "1");
  else headers.delete(VIEW_AS_HEADER);
  return NextResponse.next({ request: { headers } });
}

/**
 * Sends www visitors to the main address, refuses API writes from other
 * sites, sends signed-out visitors to /login, admins who still need an
 * authenticator code to /verify, and signed-in people away from /login.
 * Every API route still checks access itself.
 */
export const proxy = auth((request) => {
  const { pathname, search, origin } = request.nextUrl;

  // Before anything else, API routes included: sign-in only works on the
  // main address. 308 keeps the method, so a form post still arrives.
  const wwwTarget = wwwRedirectTarget(
    [request.headers.get("host"), request.headers.get("x-forwarded-host")],
    pathname + search,
  );
  if (wwwTarget) return NextResponse.redirect(wwwTarget, 308);

  if (pathname.startsWith("/api")) {
    // A request that changes something must come from this site's own pages
    // (lib/request-origin.ts), so another site can't make it in someone's name.
    if (
      isCrossSiteWrite({
        method: request.method,
        origin: request.headers.get("origin"),
        secFetchSite: request.headers.get("sec-fetch-site"),
        hosts: [request.headers.get("host"), request.headers.get("x-forwarded-host")],
      })
    ) {
      return NextResponse.json(
        { error: "Requests from other sites are refused.", code: "CROSS_SITE_REQUEST" },
        { status: 403 },
      );
    }
    // "View as" is read-only: nothing changes except switching person or
    // stopping (lib/view-as-names.ts).
    const gate = viewAsGate({ method: request.method, pathname, hasCookie: Boolean(request.cookies.get(VIEW_AS_COOKIE)?.value) });
    if (gate === "refuse") {
      return NextResponse.json({ error: VIEW_AS_READ_ONLY_MESSAGE, code: "VIEW_AS_READ_ONLY" }, { status: 403 });
    }
    // API routes (including Auth.js's own) do their own auth checks.
    return forward(request.headers, gate === "mark");
  }
  const signedIn = Boolean(request.auth?.user?.id);
  const isLoginRoute = pathname.startsWith("/login");
  const isVerifyRoute = pathname === "/verify";
  const viewing = viewAsGate({ method: request.method, pathname, hasCookie: Boolean(request.cookies.get(VIEW_AS_COOKIE)?.value) }) === "mark";

  if (!signedIn) {
    return isLoginRoute ? forward(request.headers, viewing) : NextResponse.redirect(new URL("/login", origin));
  }

  if (request.auth?.mfa === "pending") {
    if (isVerifyRoute) return forward(request.headers, viewing);
    const verify = new URL("/verify", origin);
    if (!isLoginRoute && pathname !== "/") verify.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(verify);
  }

  // Signed-in users have no reason to see the login page. /verify decides
  // for itself from the database, so it's never redirected here.
  if (isLoginRoute) {
    return NextResponse.redirect(new URL("/dashboard", origin));
  }
  return forward(request.headers, viewing);
});

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - the installable app's manifest, service worker and offline page,
     *   which a browser fetches without the sign-in cookie (December 2, 2026)
     */
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|.*\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
