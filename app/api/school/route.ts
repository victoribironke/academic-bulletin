import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { isAdministrator, requireApiUser } from "@/lib/api-auth";
import { schoolWorkspace } from "@/lib/oversight/school";
import { couldNot } from "@/lib/messages";

/**
 * GET /api/school - Task L1: the Dean's school workspace (their own school).
 * Academic Planning passes ?schoolId= for any school, and gets the list of
 * schools to choose from.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireApiUser(["DEAN", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const admin = isAdministrator(auth.user);
    const schools = admin ? await prisma.school.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, code: true } }) : [];
    const requested = new URL(request.url).searchParams.get("schoolId");
    const schoolId = admin ? (requested ?? schools[0]?.id ?? null) : auth.user.schoolId;
    if (!schoolId) {
      return NextResponse.json({ error: "Your account isn't linked to a school yet. Ask Academic Planning to link it." }, { status: 409 });
    }
    const workspace = await schoolWorkspace(schoolId);
    if (!workspace) return NextResponse.json({ error: "School not found" }, { status: 404 });
    return NextResponse.json({ ...workspace, schools, canReturn: auth.user.role === "DEAN" || admin });
  } catch (error) {
    console.error("Failed to load the school workspace:", error);
    return NextResponse.json({ error: couldNot("load the school") }, { status: 500 });
  }
}
