/**
 * Task K7: search sits behind one interface, so a dedicated search service
 * can replace PostgreSQL later without changing any screen. Every caller
 * asks searchProvider(); only this file knows which one is in use.
 */
import { searchEverything, type SearchGroup } from "@/lib/search/query";
import { refreshIfStale, refreshSearchIndex } from "@/lib/search/sync";

export type SearchAnswer = { groups: SearchGroup[]; tookMs: number };

export interface SearchProvider {
  /** For logs and the control tower. */
  readonly name: string;
  /** Everything this role may see that matches, grouped by type. */
  search(role: string, query: string): Promise<SearchAnswer>;
  /** Brings the index up to date; `full` rebuilds it. */
  refresh(options?: { full?: boolean }): Promise<unknown>;
  /** Refreshes when the index is older than the settings allow. */
  refreshIfStale(): Promise<unknown>;
}

const postgres: SearchProvider = {
  name: "PostgreSQL",
  search: searchEverything,
  refresh: (options) => refreshSearchIndex(options ?? {}),
  refreshIfStale,
};

export function searchProvider(): SearchProvider {
  return postgres;
}
