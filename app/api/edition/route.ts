import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { EDITION_ROLES, EditionError, editionView, runEditionAction } from "@/lib/edition/edition";
import { couldNot } from "@/lib/messages";
import { calendarNow } from "@/lib/clock";

/**
 * Release R5: the whole bulletin's Phases 6 to 10 (N4).
 *
 * GET: the edition as the caller's desk sees it (Academic Planning, Babcock
 * Press or the Registry).
 * POST { action, ... }: one step (lib/edition/edition.ts says who takes which).
 */
export async function GET() {
  try {
    const auth = await requireApiUser(EDITION_ROLES);
    if (!auth.ok) return auth.response;
    return NextResponse.json(await editionView(auth.user, await calendarNow()));
  } catch (error) {
    if (error instanceof EditionError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("Failed to load the edition:", error);
    return NextResponse.json({ error: couldNot("load the Bulletin Edition") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(EDITION_ROLES);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Send the step to take." }, { status: 400 });
    return NextResponse.json(await runEditionAction(auth.user, body, await calendarNow()));
  } catch (error) {
    if (error instanceof EditionError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("Failed to take an edition step:", error);
    return NextResponse.json({ error: couldNot("save that step") }, { status: 500 });
  }
}
