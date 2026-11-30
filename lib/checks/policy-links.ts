/**
 * Task H9 (R1): every check message links to the Academic Policy section
 * behind it (package file 05). The map, with each heading's anchor, lives in
 * config/policy-links.json, apart from the rest of the policy settings, so
 * the draft page loads only this small file. Checks that come from the
 * bulletin rules rather than the policy have no link.
 */
import links from "@/config/policy-links.json";

export type PolicyLink = { title: string; href: string };

const SECTIONS = (links as { sections: Record<string, { title: string; anchor: string }> }).sections;

/** The policy section behind a check (V1 to V26), or null when it has none. */
export function policyLinkFor(rule: string): PolicyLink | null {
  const section = SECTIONS[rule];
  return section ? { title: section.title, href: `/policy#${section.anchor}` } : null;
}

/** Every check that has a policy section, for tests. */
export function policyLinkedRules(): string[] {
  return Object.keys(SECTIONS);
}
