import { describe, expect, it } from "vitest";
import { insertSection, removeSection, replaceSection } from "@/lib/policy/draft-text";
import { DEFAULT_POLICY_WINDOW, newPolicyMarkdown, policyStage, touchesCheckRules, type NewPolicy } from "@/lib/policy/suggestions";
import { splitPolicy } from "@/lib/policy/sections";

// The new Academic Policy (site restructure, Stage 3, December 2, 2026).

describe("the new policy's calendar", () => {
  it("opens at the midpoint of drafting, January 12, closes with it on February 16, then consolidation and approval", () => {
    expect(policyStage("2026-12-02", DEFAULT_POLICY_WINDOW)).toBe("BEFORE");
    expect(policyStage("2027-01-11", DEFAULT_POLICY_WINDOW)).toBe("BEFORE");
    expect(policyStage("2027-01-12", DEFAULT_POLICY_WINDOW)).toBe("SUGGESTING");
    expect(policyStage("2027-02-16", DEFAULT_POLICY_WINDOW)).toBe("SUGGESTING");
    expect(policyStage("2027-02-17", DEFAULT_POLICY_WINDOW)).toBe("CONSOLIDATING");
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

describe("editing the draft one section at a time (December 2, 2026)", () => {
  const draft = [
    "# Academic Policy 2027-2031 (draft)",
    "",
    "Cover page.",
    "",
    "# A. Programmes",
    "",
    "Programme text.",
    "",
    "## Duration",
    "",
    "Four or five years.",
    "",
    "## Duration",
    "",
    "A second section with the same title.",
    "",
    "# B. Assessment",
    "",
    "Assessment text.",
  ].join("\n");

  it("changes only the section's own lines, found by the anchors the page uses", () => {
    const changed = replaceSection(draft, "duration-1", "Duration of study", "Six years for Medicine.");
    const { sections } = splitPolicy(changed);
    expect(sections.map((section) => section.id)).toEqual(["a.-programmes", "duration", "duration-of-study", "b.-assessment"]);
    expect(sections.find((section) => section.id === "duration")?.body).toBe("Four or five years.");
    expect(sections.find((section) => section.id === "duration-of-study")).toMatchObject({ level: 2, body: "Six years for Medicine." });
    expect(changed.startsWith("# Academic Policy 2027-2031 (draft)\n\nCover page.")).toBe(true);
  });

  it("adds a section after another at its level, or at the end, and removes one", () => {
    const added = insertSection(draft, "duration", "Residency", "Two semesters on campus.");
    expect(splitPolicy(added).sections.map((section) => section.title)).toEqual(["A. Programmes", "Duration", "Residency", "Duration", "B. Assessment"]);
    expect(splitPolicy(insertSection(draft, null, "C. Appeals", "Text.")).sections.at(-1)).toMatchObject({ level: 1, title: "C. Appeals" });
    const removed = removeSection(draft, "a.-programmes");
    expect(splitPolicy(removed).sections.map((section) => section.title)).toEqual(["Duration", "Duration", "B. Assessment"]);
    expect(() => replaceSection(draft, "no-such-section", "X", "Y")).toThrow(/isn't in the draft/);
  });
});
