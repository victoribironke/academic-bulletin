import { describe, expect, it } from "vitest";
import { guardedEmail, readGuardInput } from "@/lib/email/guard";

// DAP, December 3, 2026: live email held for one inbox during the simulation.
describe("the simulation email guard", () => {
  const now = new Date("2026-12-03T10:00:00Z");

  it("takes an inbox and a last day within a month", () => {
    expect(readGuardInput({ inbox: "dap-test@babcock.edu.ng", until: "2026-12-07" }, now)).toEqual({
      inbox: "dap-test@babcock.edu.ng",
      until: "2026-12-07T22:59:59.000Z",
    });
    expect(readGuardInput({ on: false }, now)).toBeNull();
    expect(readGuardInput({ inbox: "not an email", until: "2026-12-07" }, now)).toMatch(/inbox/);
    expect(readGuardInput({ inbox: "a@b.ng", until: "2026-12-01" }, now)).toMatch(/today or later/);
    expect(readGuardInput({ inbox: "a@b.ng", until: "2027-02-01" }, now)).toMatch(/a month/);
  });

  it("sends the message to the inbox, saying who it would have reached", () => {
    const held = guardedEmail(
      { to: ["dean@babcock.edu.ng", "head@babcock.edu.ng"], subject: "Draft returned", text: "Body", html: "<p>Body</p>" },
      { inbox: "dap-test@babcock.edu.ng", until: "2026-12-07T22:59:59.000Z" },
      (text) => text,
    );
    expect(held.to).toEqual(["dap-test@babcock.edu.ng"]);
    expect(held.subject).toBe("[SIMULATION] Draft returned");
    expect(held.text).toContain("dean@babcock.edu.ng, head@babcock.edu.ng");
    expect(held.html).toContain("would have gone to");
  });
});
