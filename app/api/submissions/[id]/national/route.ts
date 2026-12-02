import { NextResponse } from "next/server";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { loadDraftData } from "@/lib/checks/run";
import { siwesSemesterFor } from "@/lib/checks/national-share";
import { NO_ACCESS, couldNot } from "@/lib/messages";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * The programme's national (CCMAS) course list and its SIWES semester, for
 * the 70/30 card on Course Structure (DAP, December 1 and 2, 2026). The card
 * works the share out from the rows on screen, saved or not, with the same
 * function the checks use (lib/checks/national-share.ts).
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }
    const data = await loadDraftData(id);
    return NextResponse.json({
      national: data.national ?? { known: false, courses: [] },
      siwes: siwesSemesterFor(data.programme.duration),
      duration: data.programme.duration,
      offersSiwes: data.offersSiwes ?? null,
    });
  } catch (error) {
    console.error("Failed to load the national curriculum list:", error);
    return NextResponse.json({ error: couldNot("load the national curriculum list") }, { status: 500 });
  }
}
