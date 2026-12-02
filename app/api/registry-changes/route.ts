import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isAdministrator, requireApiUser } from "@/lib/api-auth";
import { RegistryChangeError, registrySignOff, requestRegistryChange } from "@/lib/courses/registry-changes";
import { couldNot } from "@/lib/messages";

const SELECT = {
  id: true,
  kind: true,
  changes: true,
  reason: true,
  status: true,
  response: true,
  headsTold: true,
  requestedAt: true,
  decidedAt: true,
  masterCourse: { select: { id: true, code: true, title: true, units: true, level: true, semester: true, type: true, description: true, discoverable: true, ownerDeptId: true } },
  requestedBy: { select: { id: true, firstName: true, lastName: true, role: true, department: { select: { name: true } } } },
  decidedBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.RegistryChangeRequestSelect;

/**
 * Task B12.
 * GET /api/registry-changes: Academic Planning sees every request, open ones
 * first; a Head of Department sees what they asked for and the approved
 * changes to courses their department's programmes use. With the Course Catalogue's
 * sign-off.
 * POST /api/registry-changes { masterCourseId?, changes, reason }: ask for a
 * change (or, for DAP, a new course).
 */
export async function GET() {
  try {
    const auth = await requireApiUser(["HOD", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const cycle = await registrySignOff();
    const signedOffBy = cycle?.registrySignedOffById
      ? await prisma.user.findUnique({ where: { id: cycle.registrySignedOffById }, select: { firstName: true, lastName: true } })
      : null;
    const where: Prisma.RegistryChangeRequestWhereInput = isAdministrator(auth.user)
      ? {}
      : {
          OR: [
            { requestedById: auth.user.id },
            ...(auth.user.departmentId
              ? [
                  {
                    status: "APPROVED",
                    masterCourse: {
                      OR: [
                        { ownerDeptId: auth.user.departmentId },
                        { programmeLinks: { some: { programme: { departmentId: auth.user.departmentId } } } },
                        { submissionCourses: { some: { submission: { programme: { departmentId: auth.user.departmentId }, cycle: { isActive: true, archivedAt: null } } } } },
                      ],
                    },
                  },
                ]
              : []),
          ],
        };
    const requests = await prisma.registryChangeRequest.findMany({ where, select: SELECT, orderBy: [{ requestedAt: "desc" }], take: 300 });
    requests.sort((a, b) => Number(b.status === "OPEN") - Number(a.status === "OPEN"));
    return NextResponse.json({
      signedOff: cycle?.registrySignedOffAt
        ? { at: cycle.registrySignedOffAt.toISOString(), by: signedOffBy ? `${signedOffBy.firstName} ${signedOffBy.lastName}`.trim() : null, cycle: cycle.name }
        : null,
      requests,
      canDecide: isAdministrator(auth.user),
      canSignOff: auth.user.role === "SUPER_ADMIN",
    });
  } catch (error) {
    console.error("Failed to load Catalogue changes:", error);
    return NextResponse.json({ error: couldNot("load the Catalogue changes") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["HOD", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { masterCourseId?: unknown; changes?: unknown; reason?: unknown };
    const created = await requestRegistryChange(auth.user, body);
    return NextResponse.json({ id: created.id, status: created.status }, { status: 201 });
  } catch (error) {
    if (error instanceof RegistryChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to ask for a Catalogue change:", error);
    return NextResponse.json({ error: couldNot("send the request") }, { status: 500 });
  }
}
