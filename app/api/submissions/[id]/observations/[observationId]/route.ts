import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { ObservationError, changeObservation } from "@/lib/vetting/observations";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string; observationId: string }>;
}

/**
 * PATCH /api/submissions/[id]/observations/[observationId] { action, note? }
 * "settle" or "reopen" (any of Academic Planning), "edit" with a new note
 * (its author). Observations are never deleted.
 */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const { id, observationId } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const archived = await refuseIfArchived(id);
    if (archived) return archived;
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; note?: unknown };
    return NextResponse.json({ observations: await changeObservation(auth.user, id, observationId, body) });
  } catch (error) {
    if (error instanceof ObservationError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to change an observation:", error);
    return NextResponse.json({ error: couldNot("change the observation") }, { status: 500 });
  }
}
