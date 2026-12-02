import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { restoreCycle } from "@/lib/cycles/archive";
import { couldNot } from "@/lib/messages";

/** POST: brings an archived cycle back from the Archive, closed (task A2). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const result = await restoreCycle({ cycleId: id, actorId: auth.user.id });
    if (!result.ok) {
      return NextResponse.json({ error: result.message, code: result.code }, { status: result.status });
    }
    return NextResponse.json({ restored: true, summary: result.summary });
  } catch (error) {
    console.error("Failed to restore review cycle:", error);
    return NextResponse.json({ error: couldNot("restore the review cycle") }, { status: 500 });
  }
}
