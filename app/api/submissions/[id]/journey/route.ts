/**
 * The journey strip (Stage 3, lib/submissions/journey.ts): the five stages,
 * where the programme is, who holds it, since when and when it's due back, and
 * the full history. For anyone who may read the programme.
 */
import { NextResponse } from "next/server";
import { canReadSubmission, canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { loadJourney } from "@/lib/submissions/journey";
import { NO_ACCESS, couldNot } from "@/lib/messages";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    const { id } = await params;
    if (!(await canViewSubmission(auth.user, id)) && !(await canReadSubmission(auth.user, id))) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }
    const journey = await loadJourney(id);
    if (!journey) return NextResponse.json({ error: "That programme wasn't found." }, { status: 404 });
    return NextResponse.json(journey);
  } catch (error) {
    console.error("Failed to load the journey:", error);
    return NextResponse.json({ error: couldNot("load where this programme is") }, { status: 500 });
  }
}
