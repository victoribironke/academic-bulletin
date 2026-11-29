/**
 * Task K7: searches that find nothing are counted (without who searched,
 * and never anything that looks like an email address or phone number) so
 * DAP can see what people look for and add synonyms.
 */
import prisma from "@/lib/prisma";
import { foldText } from "@/lib/search/normalise";

export const MISS_QUERY_MAX = 100;
export const SYNONYM_LIMITS = { minTerms: 2, maxTerms: 8, termMax: 60 } as const;

/** A query worth keeping: plain words, nothing that could identify a person. */
export function missQuery(raw: string): string | null {
  const query = foldText(raw).replace(/\s+/g, " ").trim().slice(0, MISS_QUERY_MAX);
  if (query.length < 2) return null;
  if (/@/.test(raw)) return null; // an email address
  if ((raw.match(/\d/g) ?? []).length >= 7) return null; // a phone or staff number
  return query;
}

/** Counts one search that found nothing. Never fails the search. */
export async function recordSearchMiss(raw: string): Promise<void> {
  const query = missQuery(raw);
  if (!query) return;
  try {
    const now = new Date();
    await prisma.searchMiss.upsert({
      where: { query },
      create: { query, firstSeenAt: now, lastSeenAt: now },
      // Still failing after DAP dealt with it: it comes back to the list.
      update: { count: { increment: 1 }, lastSeenAt: now, handledAt: null },
    });
  } catch (error) {
    console.error("Couldn't count a failed search:", error);
  }
}

/** Reads a synonym group from a request: 2 to 8 words or phrases. */
export function readSynonymGroup(value: unknown): { ok: true; words: string[] } | { ok: false; message: string } {
  if (!Array.isArray(value)) return { ok: false, message: "List the words that mean the same." };
  const words = [...new Set(value.map((item) => (typeof item === "string" ? foldText(item).replace(/\s+/g, " ").trim() : "")).filter(Boolean))];
  if (words.length < SYNONYM_LIMITS.minTerms) return { ok: false, message: "Give at least two different words or phrases that mean the same." };
  if (words.length > SYNONYM_LIMITS.maxTerms) return { ok: false, message: `Give at most ${SYNONYM_LIMITS.maxTerms} words or phrases in one group.` };
  if (words.some((word) => word.length > SYNONYM_LIMITS.termMax)) return { ok: false, message: `Keep each to ${SYNONYM_LIMITS.termMax} characters.` };
  return { ok: true, words };
}
