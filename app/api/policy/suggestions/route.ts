/**
 * The new Academic Policy's suggestions (Stage 3, lib/policy/suggestions.ts).
 *   GET  the suggestions this person may see, the dates and what they may do;
 *   POST a Head, Dean or DAP suggests a change to a section, or a new section.
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { calendarNow } from "@/lib/clock";
import { PolicySuggestionError, createSuggestion, listSuggestions } from "@/lib/policy/suggestions";
import { couldNot } from "@/lib/messages";

export async function GET() {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: ["LECTURER", "COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listSuggestions(auth.user, await calendarNow()), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to load the policy suggestions:", error);
    return NextResponse.json({ error: couldNot("load the suggestions") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["HOD", "DEAN", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    try {
      return NextResponse.json(await createSuggestion(auth.user, body, await calendarNow()), { status: 201 });
    } catch (error) {
      if (error instanceof PolicySuggestionError) {
        return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    console.error("Failed to save the policy suggestion:", error);
    return NextResponse.json({ error: couldNot("save the suggestion") }, { status: 500 });
  }
}
