/** PATCH { approve, note }: the Super Administrator authorises (for 30 days) or declines an official copy. */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { OfficialCopyError, decideOfficialCopy } from "@/lib/bulletin/official-copies";
import { couldNot } from "@/lib/messages";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as { approve?: unknown; note?: unknown };
    try {
      await decideOfficialCopy(auth.user, id, body);
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof OfficialCopyError) return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      throw error;
    }
  } catch (error) {
    console.error("Failed to decide the official copy request:", error);
    return NextResponse.json({ error: couldNot("save the decision") }, { status: 500 });
  }
}
