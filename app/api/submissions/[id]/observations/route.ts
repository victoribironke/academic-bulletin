import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { ObservationError, addObservation, listObservations } from "@/lib/vetting/observations";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/submissions/[id]/observations - DAP officers' notes and
 * observations on a programme (Academic Planning only; the department never
 * sees them), with the draft's sections to note them against.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    return NextResponse.json({
      observations: await listObservations(auth.user, id),
      sections: Object.entries(SECTION_TITLES).map(([key, title]) => ({ key, title })),
    });
  } catch (error) {
    console.error("Failed to read observations:", error);
    return NextResponse.json({ error: couldNot("read the observations") }, { status: 500 });
  }
}

/** POST /api/submissions/[id]/observations { section?, note } - notes one, without telling the department. */
export async function POST(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const archived = await refuseIfArchived(id);
    if (archived) return archived;
    const body = (await request.json().catch(() => ({}))) as { section?: unknown; note?: unknown; shared?: unknown };
    return NextResponse.json({ observations: await addObservation(auth.user, id, body) }, { status: 201 });
  } catch (error) {
    if (error instanceof ObservationError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to note an observation:", error);
    return NextResponse.json({ error: couldNot("note the observation") }, { status: 500 });
  }
}
