import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { isMissingSearchTable } from "@/lib/search/sync";
import { searchProvider } from "@/lib/search/provider";
import { recordSearchMiss } from "@/lib/search/misses";

/**
 * GET /api/search?q=: everything a person may see that matches, grouped by
 * type (tasks K1 to K4, K6). Refreshes the index first when it is older than
 * the settings allow. A search that finds nothing is counted for DAP (K7).
 */
export async function GET(request: Request) {
  try {
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    const query = new URL(request.url).searchParams.get("q") ?? "";
    const provider = searchProvider();
    await provider.refreshIfStale();
    const answer = await provider.search(auth.user.role, query);
    // K7: a search that found nothing is counted for DAP, without who searched.
    if (answer.groups.length === 0 && query.trim().length >= 2) await recordSearchMiss(query);
    return NextResponse.json(answer);
  } catch (error) {
    if (isMissingSearchTable(error)) {
      return NextResponse.json({ error: "Search isn't switched on yet on this site.", code: "NOT_SWITCHED_ON" }, { status: 503 });
    }
    console.error("Search failed:", error);
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }
}
