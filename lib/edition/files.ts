/**
 * Files of the whole bulletin's edition (N6, N7, N8): the Senate minutes,
 * Babcock Press's proofs and the published files. They are kept under
 * edition-files/ and read only through the edition (lib/edition/edition.ts),
 * never through the general file address.
 */
import { randomBytes } from "node:crypto";

export const EDITION_FILE_PREFIX = "edition-files/";
/** A whole-bulletin proof is large; 60 MB covers it. */
export const EDITION_FILE_MAX_BYTES = 60 * 1024 * 1024;

export const EDITION_FILE_KINDS = ["SENATE_MINUTES", "PROOF", "FINAL_PROOF", "PUBLISHED"] as const;
export type EditionFileKind = (typeof EDITION_FILE_KINDS)[number];

export function editionFileKeyFor(editionId: string): string {
  return `${EDITION_FILE_PREFIX}${editionId}/${Date.now()}-${randomBytes(6).toString("hex")}.pdf`;
}

export function isEditionFileKey(key: string): boolean {
  return key.startsWith(EDITION_FILE_PREFIX);
}

/** A key this edition's upload made. */
export function isEditionFileKeyFor(editionId: string, key: string): boolean {
  return key.startsWith(`${EDITION_FILE_PREFIX}${editionId}/`) && /^edition-files\/[A-Za-z0-9_-]+\/\d+-[0-9a-f]{12}\.pdf$/.test(key);
}
