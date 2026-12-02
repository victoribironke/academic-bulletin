/**
 * PATCH /api/policy/suggestions/[id] { action, ... }: the author edits or
 * withdraws; the Dean endorses or declines; DAP accepts, merges, declines,
 * flags or reconsiders (Stage 3, lib/policy/suggestions.ts).
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { calendarNow } from "@/lib/clock";
import { PolicySuggestionError, actOnSuggestion } from "@/lib/policy/suggestions";
import { couldNot } from "@/lib/messages";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireApiUser(["HOD", "DEAN", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    try {
      return NextResponse.json(await actOnSuggestion(auth.user, id, body, await calendarNow()));
    } catch (error) {
      if (error instanceof PolicySuggestionError) {
        return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    console.error("Failed to update the policy suggestion:", error);
    return NextResponse.json({ error: couldNot("update the suggestion") }, { status: 500 });
  }
}
