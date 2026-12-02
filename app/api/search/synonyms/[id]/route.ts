import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { requireDeleteConfirmation } from "@/lib/archive";
import { clearSynonymCache } from "@/lib/search/query";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** DELETE /api/search/synonyms/[id] { confirm: "DELETE" } - Task K7: DAP removes one of its synonym groups. */
export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const refused = await requireDeleteConfirmation(request, "synonym group");
    if (refused) return refused;
    const group = await prisma.searchSynonym.findUnique({ where: { id } });
    if (!group) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await prisma.searchSynonym.delete({ where: { id } });
    await recordActivity({
      actorId: auth.user.id,
      action: "SEARCH_SYNONYM_REMOVED",
      entityType: "SEARCH",
      entityId: id,
      description: `Removed search synonyms: ${group.words.join(", ")}.`,
    });
    clearSynonymCache();
    return NextResponse.json({ removed: true });
  } catch (error) {
    console.error("Failed to remove synonyms:", error);
    return NextResponse.json({ error: couldNot("remove the synonyms") }, { status: 500 });
  }
}
