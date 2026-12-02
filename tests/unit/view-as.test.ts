import { beforeAll, describe, expect, it } from "vitest";
import { readViewAs, signViewAs } from "@/lib/view-as";
import { VIEW_AS_HOURS, viewAsGate } from "@/lib/view-as-names";

// "View as" (DAP, December 2, 2026): the signed cookie and the proxy's rule.

beforeAll(() => {
  process.env.AUTH_SECRET ??= "unit-test-secret-for-view-as";
});

describe("the view cookie", () => {
  it("names both people and ends after two hours", () => {
    const now = Date.UTC(2026, 11, 2, 8, 0);
    const signed = signViewAs("super-1", "head-1", now);
    expect(signed).not.toBeNull();
    expect(signed!.expires.getTime() - now).toBe(VIEW_AS_HOURS * 60 * 60_000);
    expect(readViewAs(signed!.value, now + 60_000)).toEqual({ by: "super-1", as: "head-1", exp: signed!.expires.getTime() });
    expect(readViewAs(signed!.value, signed!.expires.getTime())).toBeNull();
  });

  it("refuses a value that was changed, forged or cut", () => {
    const signed = signViewAs("super-1", "head-1")!;
    const [payload, signature] = signed.value.split(".");
    const swapped = Buffer.from(JSON.stringify({ by: "super-1", as: "dean-9", exp: Date.now() + 60_000 })).toString("base64url");
    expect(readViewAs(`${swapped}.${signature}`)).toBeNull();
    expect(readViewAs(`${payload}.${signature.slice(0, -2)}xx`)).toBeNull();
    expect(readViewAs(payload)).toBeNull();
    expect(readViewAs(`${signed.value}.extra`)).toBeNull();
    expect(readViewAs("")).toBeNull();
    expect(readViewAs(null)).toBeNull();
  });
});

describe("the proxy's rule while viewing", () => {
  const gate = (method: string, pathname: string, hasCookie = true) => viewAsGate({ method, pathname, hasCookie });

  it("leaves every request alone when no one is viewing", () => {
    expect(gate("POST", "/api/courses", false)).toBe("pass");
    expect(gate("GET", "/dashboard", false)).toBe("pass");
  });

  it("refuses API changes and marks everything else, so the database refuses writes too", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) expect(gate(method, "/api/courses/abc")).toBe("refuse");
    expect(gate("GET", "/api/submissions/abc")).toBe("mark");
    expect(gate("HEAD", "/api/submissions/abc")).toBe("mark");
    expect(gate("GET", "/dashboard")).toBe("mark");
    // A server action posts to the page itself: marked, never refused, so signing out works.
    expect(gate("POST", "/dashboard")).toBe("mark");
  });

  it("lets switching, stopping, signing in and out and the authenticator code through", () => {
    expect(gate("POST", "/api/view-as")).toBe("pass");
    expect(gate("POST", "/api/auth/signout")).toBe("pass");
    expect(gate("POST", "/api/mfa/verify")).toBe("pass");
    expect(gate("GET", "/login")).toBe("pass");
    expect(gate("GET", "/verify")).toBe("pass");
    expect(gate("POST", "/api/view-as-other")).toBe("refuse");
  });
});
