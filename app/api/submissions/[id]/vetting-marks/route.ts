import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { EarlyVettingError, clearMark, listMarks, setMark } from "@/lib/vetting/early";
import { couldNot } from "@/lib/messages";

type RouteParams = { params: Promise<{ id: string }> };

/** Vetting while the department drafts (December 2, 2026): Academic Planning's section marks. */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listMarks(id));
  } catch (error) {
    console.error("Failed to load the section marks:", error);
    return NextResponse.json({ error: couldNot("load the section marks") }, { status: 500 });
  }
}

/** PUT { section, status: LOOKS_RIGHT | NEEDS_WORK | CLEAR, note } */
export async function PUT(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { section?: unknown; status?: unknown; note?: unknown };
    if (body.status === "CLEAR") {
      if (typeof body.section !== "string") return NextResponse.json({ error: "Say which section." }, { status: 400 });
      return NextResponse.json(await clearMark(auth.user, id, body.section));
    }
    return NextResponse.json(await setMark(auth.user, id, body));
  } catch (error) {
    if (error instanceof EarlyVettingError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to mark a section:", error);
    return NextResponse.json({ error: couldNot("mark the section") }, { status: 500 });
  }
}
