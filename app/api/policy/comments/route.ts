/**
 * Comments on the draft Academic Policy 2027-2031 (lib/policy/draft.ts).
 *   POST a Head, Dean or DAP comments on a section: { sectionId, body }.
 * The comments come with the draft (GET /api/policy/draft).
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { calendarNow } from "@/lib/clock";
import { addComment } from "@/lib/policy/draft";
import { PolicySuggestionError } from "@/lib/policy/suggestions";
import { couldNot } from "@/lib/messages";

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["HOD", "DEAN", "PROGRAMME_COORDINATOR", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    try {
      return NextResponse.json(await addComment(auth.user, body, await calendarNow()), { status: 201 });
    } catch (error) {
      if (error instanceof PolicySuggestionError) {
        return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    console.error("Failed to save the comment on the draft policy:", error);
    return NextResponse.json({ error: couldNot("save the comment") }, { status: 500 });
  }
}
