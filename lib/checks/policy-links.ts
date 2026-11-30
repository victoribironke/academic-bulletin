/**
 * Task H9 (R1): every check message links to the Academic Policy section
 * behind it (package file 05). The map lives in config/academic-policy.json
 * (policySections), by the heading's title, so the link opens
 * /policy#<the heading's anchor>. Checks that come from the bulletin rules
 * rather than the policy have no link.
 */
import policy from "@/config/academic-policy.json";
import { policyAnchor } from "@/lib/policy/sections";

export type PolicyLink = { title: string; href: string };

const SECTIONS: Record<string, string> = (policy as { policySections?: Record<string, string> }).policySections ?? {};

/** The policy section behind a check (V1 to V26), or null when it has none. */
export function policyLinkFor(rule: string): PolicyLink | null {
  const title = SECTIONS[rule];
  return title ? { title, href: `/policy#${policyAnchor(title)}` } : null;
}

/** Every check that has a policy section, for tests and the help panel. */
export function policyLinkedRules(): string[] {
  return Object.keys(SECTIONS);
}
