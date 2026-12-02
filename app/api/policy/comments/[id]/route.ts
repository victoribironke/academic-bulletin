/**
 * One comment on the draft Academic Policy 2027-2031 (lib/policy/draft.ts).
 *   PATCH { reply }: the Super Administrator or DAP replies;
 *   DELETE: the author takes it back before anyone replies.
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { calendarNow } from "@/lib/clock";
import { removeComment, replyToComment } from "@/lib/policy/draft";
import { PolicySuggestionError } from "@/lib/policy/suggestions";
import { couldNot } from "@/lib/messages";

type RouteParams = { params: Promise<{ id: string }> };

const refused = (error: unknown) =>
  error instanceof PolicySuggestionError
    ? NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status })
    : null;

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    try {
      await replyToComment(auth.user, id, body, await calendarNow());
      return NextResponse.json({ ok: true });
    } catch (error) {
      const response = refused(error);
      if (response) return response;
      throw error;
    }
  } catch (error) {
    console.error("Failed to reply to the comment:", error);
    return NextResponse.json({ error: couldNot("save the reply") }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: RouteParams) {
  try {
    const auth = await requireApiUser(["HOD", "DEAN", "PROGRAMME_COORDINATOR", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    try {
      await removeComment(auth.user, id, await calendarNow());
      return NextResponse.json({ ok: true });
    } catch (error) {
      const response = refused(error);
      if (response) return response;
      throw error;
    }
  } catch (error) {
    console.error("Failed to take back the comment:", error);
    return NextResponse.json({ error: couldNot("take back the comment") }, { status: 500 });
  }
}
