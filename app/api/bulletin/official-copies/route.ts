/**
 * Official copies of the curriculum, without the DRAFT mark (lib/bulletin/official-copies.ts).
 *   GET  the current cycle's requests: the Super Administrator's all, anyone else's own;
 *   POST { level, id, reason }: ask for one, once the cycle is complete.
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { canExportBulletin } from "@/lib/bulletin/access";
import { type ExportScope, OfficialCopyError, listOfficialCopies, requestOfficialCopy } from "@/lib/bulletin/official-copies";
import { NO_ACCESS, couldNot } from "@/lib/messages";

const LEVELS = ["programme", "department", "school", "college", "institution"] as const;

export async function GET() {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listOfficialCopies(auth.user), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to load the official copy requests:", error);
    return NextResponse.json({ error: couldNot("load the requests") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as { level?: unknown; id?: unknown; reason?: unknown };
    const level = LEVELS.find((item) => item === body.level);
    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : null;
    if (!level || (level !== "institution" && !id)) return NextResponse.json({ error: "Choose what to copy." }, { status: 400 });
    const scope: ExportScope = { level, id: level === "institution" ? null : id };
    const allowed = await canExportBulletin(auth.user, {
      level,
      programmeId: level === "programme" ? id : null,
      departmentId: level === "department" ? id : null,
      schoolId: level === "school" ? id : null,
      college: level === "college" ? id : null,
    });
    if (!allowed) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    try {
      return NextResponse.json(await requestOfficialCopy(auth.user, scope, body.reason), { status: 201 });
    } catch (error) {
      if (error instanceof OfficialCopyError) return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      throw error;
    }
  } catch (error) {
    console.error("Failed to ask for an official copy:", error);
    return NextResponse.json({ error: couldNot("send the request") }, { status: 500 });
  }
}
