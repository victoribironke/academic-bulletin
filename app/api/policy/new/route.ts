/**
 * The new Academic Policy as the accepted suggestions make it (Stage 3,
 * lib/policy/suggestions.ts).
 *   GET  the policy, section by section, marked where it changed;
 *   POST { action: "APPROVE_FOR_SENATE" } or { action: "MAKE_CURRENT", versionId }:
 *        the Super Administrator's.
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { calendarNow } from "@/lib/clock";
import { PolicySuggestionError, approveForSenate, buildNewPolicy, makeNewPolicyCurrent } from "@/lib/policy/suggestions";
import { couldNot } from "@/lib/messages";

export async function GET() {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: ["LECTURER", "COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    return NextResponse.json(await buildNewPolicy(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to build the new Academic Policy:", error);
    return NextResponse.json({ error: couldNot("build the new policy") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as { action?: unknown; versionId?: unknown };
    try {
      if (body.action === "APPROVE_FOR_SENATE") return NextResponse.json(await approveForSenate(auth.user, await calendarNow()), { status: 201 });
      if (body.action === "MAKE_CURRENT" && typeof body.versionId === "string") return NextResponse.json(await makeNewPolicyCurrent(auth.user, body.versionId));
      return NextResponse.json({ error: "Unknown step." }, { status: 400 });
    } catch (error) {
      if (error instanceof PolicySuggestionError) {
        return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    console.error("Failed to approve the new Academic Policy:", error);
    return NextResponse.json({ error: couldNot("approve the new policy") }, { status: 500 });
  }
}
