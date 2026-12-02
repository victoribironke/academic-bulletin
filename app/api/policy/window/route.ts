/** PUT /api/policy/window: the Super Administrator sets the new Academic Policy's dates (Stage 3). */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { PolicySuggestionError, savePolicyWindow } from "@/lib/policy/suggestions";
import { couldNot } from "@/lib/messages";

export async function PUT(request: Request) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    try {
      return NextResponse.json(await savePolicyWindow(body, auth.user));
    } catch (error) {
      if (error instanceof PolicySuggestionError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  } catch (error) {
    console.error("Failed to set the policy's dates:", error);
    return NextResponse.json({ error: couldNot("save the dates") }, { status: 500 });
  }
}
