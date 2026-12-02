/**
 * The draft Academic Policy 2027-2031 (lib/policy/draft.ts).
 *   GET  the draft, if this person may read it yet, with the comments they may see;
 *   POST the Super Administrator's change: START_FROM_CURRENT, REPLACE_ALL,
 *        EDIT_SECTION, ADD_SECTION or REMOVE_SECTION (each a new revision).
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { calendarNow } from "@/lib/clock";
import { readDraftView, saveDraft } from "@/lib/policy/draft";
import { PolicySuggestionError } from "@/lib/policy/suggestions";
import { couldNot } from "@/lib/messages";

export async function GET() {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: ["LECTURER", "COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    return NextResponse.json(await readDraftView(auth.user, await calendarNow()), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to load the draft Academic Policy:", error);
    return NextResponse.json({ error: couldNot("load the draft policy") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    try {
      return NextResponse.json(await saveDraft(auth.user, body), { status: 201 });
    } catch (error) {
      if (error instanceof PolicySuggestionError) {
        return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    console.error("Failed to save the draft Academic Policy:", error);
    return NextResponse.json({ error: couldNot("save the draft policy") }, { status: 500 });
  }
}
