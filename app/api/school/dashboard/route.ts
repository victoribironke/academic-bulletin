import { NextResponse } from "next/server";
import { isAdministrator, requireApiUser } from "@/lib/api-auth";
import { schoolDashboard } from "@/lib/oversight/school-dashboard";
import { couldNot } from "@/lib/messages";

/**
 * GET /api/school/dashboard - the Dean's Home: every department and programme
 * in their school (Academic Planning passes ?schoolId= for any school).
 */
export async function GET(request: Request) {
  try {
    const auth = await requireApiUser(["DEAN", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const requested = new URL(request.url).searchParams.get("schoolId");
    const schoolId = isAdministrator(auth.user) ? requested : auth.user.schoolId;
    if (!schoolId) {
      return NextResponse.json({ error: "Your account isn't linked to a school yet. Ask Academic Planning to link it." }, { status: 409 });
    }
    const dashboard = await schoolDashboard(schoolId);
    if (!dashboard) return NextResponse.json({ error: "School not found" }, { status: 404 });
    return NextResponse.json(dashboard);
  } catch (error) {
    console.error("Failed to build the school dashboard:", error);
    return NextResponse.json({ error: couldNot("load the school dashboard") }, { status: 500 });
  }
}
