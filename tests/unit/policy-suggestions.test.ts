import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY_WINDOW, newPolicyMarkdown, policyStage, touchesCheckRules, type NewPolicy } from "@/lib/policy/suggestions";
import { splitPolicy } from "@/lib/policy/sections";

// The new Academic Policy (site restructure, Stage 3, December 2, 2026).

describe("the new policy's calendar", () => {
  it("opens on January 5, closes on March 9, then consolidation and approval", () => {
    expect(policyStage("2026-12-02", DEFAULT_POLICY_WINDOW)).toBe("BEFORE");
    expect(policyStage("2027-01-05", DEFAULT_POLICY_WINDOW)).toBe("SUGGESTING");
    expect(policyStage("2027-03-09", DEFAULT_POLICY_WINDOW)).toBe("SUGGESTING");
    expect(policyStage("2027-03-10", DEFAULT_POLICY_WINDOW)).toBe("CONSOLIDATING");
    expect(policyStage("2027-04-30", DEFAULT_POLICY_WINDOW)).toBe("CONSOLIDATING");
    expect(policyStage("2027-05-01", DEFAULT_POLICY_WINDOW)).toBe("APPROVING");
  });
});

describe("suggestions that change a rule the checks use", () => {
  it("are flagged from their words", () => {
    expect(touchesCheckRules("A student may register for a maximum load of 26 credit units.")).toBe(true);
    expect(touchesCheckRules("Raise the minimum CGPA for graduation.")).toBe(true);
    expect(touchesCheckRules("Shorten the minimum duration to three years.")).toBe(true);
    expect(touchesCheckRules("Library opening hours change on Sundays.")).toBe(false);
  });
});

describe("the new policy's text", () => {
  it("writes back sections the way the policy reader splits them", () => {
    const draft: NewPolicy = {
      title: "Babcock University Academic Policy",
      intro: "Cover page.",
      sections: [
        { id: "admissions", level: 1, title: "Admissions", body: "Five credits.", changed: false, added: false, suggestionIds: [] },
        { id: "siwes", level: 2, title: "SIWES", body: "One six-month placement.", changed: true, added: false, suggestionIds: ["a"] },
      ],
      conflicts: [],
      undecided: 0,
      accepted: 1,
    };
    const again = splitPolicy(newPolicyMarkdown(draft));
    expect(again.title).toBe("Babcock University Academic Policy");
    expect(again.sections.map((section) => [section.level, section.title, section.body])).toEqual([
      [1, "Admissions", "Five credits."],
      [2, "SIWES", "One six-month placement."],
    ]);
  });
});
