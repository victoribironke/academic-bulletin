import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { readSynonymGroup } from "@/lib/search/misses";
import { clearSynonymCache } from "@/lib/search/query";
import { couldNot } from "@/lib/messages";

/**
 * POST /api/search/synonyms { words, missId? } - Task K7: DAP adds words that
 * mean the same, so a search for one finds the others. With missId, the
 * failed search it answers is marked dealt with.
 */
export async function POST(request: Request) {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { words?: unknown; missId?: unknown };
    const read = readSynonymGroup(body.words);
    if (!read.ok) return NextResponse.json({ error: read.message }, { status: 400 });
    const group = await prisma.$transaction(async (tx) => {
      const created = await tx.searchSynonym.create({ data: { words: read.words, createdById: auth.user.id } });
      if (typeof body.missId === "string") {
        await tx.searchMiss.updateMany({ where: { id: body.missId }, data: { handledAt: new Date() } });
      }
      await recordActivity(
        {
          actorId: auth.user.id,
          action: "SEARCH_SYNONYM_ADDED",
          entityType: "SEARCH",
          entityId: created.id,
          description: `Added search synonyms: ${read.words.join(", ")}.`,
        },
        tx,
      );
      return created;
    });
    clearSynonymCache();
    return NextResponse.json({ id: group.id, words: group.words }, { status: 201 });
  } catch (error) {
    console.error("Failed to add synonyms:", error);
    return NextResponse.json({ error: couldNot("add the synonyms") }, { status: 500 });
  }
}
