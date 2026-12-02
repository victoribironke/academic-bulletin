import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { SEARCH_SETTINGS } from "@/lib/search/config";
import { couldNot } from "@/lib/messages";

/**
 * GET /api/search/misses - Task K7: searches that found nothing, most asked
 * first (still open, then dealt with), and the synonyms in use: the settings
 * file's and DAP's own. No one's name is ever kept with a search.
 */
export async function GET(request: Request) {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const showHandled = new URL(request.url).searchParams.get("handled") === "1";
    const [misses, synonyms] = await Promise.all([
      prisma.searchMiss.findMany({
        where: showHandled ? {} : { handledAt: null },
        orderBy: [{ count: "desc" }, { lastSeenAt: "desc" }],
        take: 200,
      }),
      prisma.searchSynonym.findMany({ orderBy: { createdAt: "desc" } }),
    ]);
    return NextResponse.json({
      misses: misses.map((miss) => ({ ...miss, firstSeenAt: miss.firstSeenAt.toISOString(), lastSeenAt: miss.lastSeenAt.toISOString(), handledAt: miss.handledAt?.toISOString() ?? null })),
      synonyms: synonyms.map((group) => ({ id: group.id, words: group.words, createdAt: group.createdAt.toISOString() })),
      builtIn: SEARCH_SETTINGS.synonyms,
    });
  } catch (error) {
    console.error("Failed to load failed searches:", error);
    return NextResponse.json({ error: couldNot("load the failed searches") }, { status: 500 });
  }
}
