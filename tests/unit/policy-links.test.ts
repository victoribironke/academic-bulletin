import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { policyLinkFor, policyLinkedRules } from "@/lib/checks/policy-links";
import { policyAnchor, splitPolicy } from "@/lib/policy/sections";

// Task H9 (R1): each check links to the Academic Policy section behind it.

const policy = splitPolicy(readFileSync(join(process.cwd(), "data/policy/academic-policy-2025-09-08.md"), "utf8"));
const anchors = new Set(policy.sections.map((section) => section.id));

describe("links from checks to the Academic Policy", () => {
  it("links the policy-backed checks of package file 05", () => {
    expect(policyLinkFor("V3")).toEqual({ title: "Academic Load", href: "/policy#academic-load" });
    expect(policyLinkFor("V21")).toEqual({ title: "Duration of Programmes", href: "/policy#duration-of-programmes" });
    expect(policyLinkFor("V26")?.href).toBe("/policy#graduation-requirements");
    expect(policyLinkFor("V7")?.href).toBe("/policy#admission-through-transfer-and-direct-entry");
  });

  it("opens a heading that exists in the policy for every linked check", () => {
    const rules = policyLinkedRules();
    expect(rules.length).toBeGreaterThanOrEqual(9);
    for (const rule of rules) {
      const link = policyLinkFor(rule)!;
      expect(anchors.has(link.href.replace("/policy#", "")), `${rule}: ${link.title}`).toBe(true);
    }
  });

  it("keeps each anchor the way the policy page writes it", () => {
    for (const rule of policyLinkedRules()) {
      const link = policyLinkFor(rule)!;
      expect(link.href, rule).toBe(`/policy#${policyAnchor(link.title)}`);
    }
  });

  it("gives no link to checks that come from the bulletin rules", () => {
    for (const rule of ["V5", "V6", "V13", "V17", "V18", "Required"]) expect(policyLinkFor(rule)).toBeNull();
  });
});
