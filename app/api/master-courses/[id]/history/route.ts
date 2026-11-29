import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** GET /api/master-courses/[id]/history - Task B12: the course's versions, newest first, each with its cycle. */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    const versions = await prisma.masterCourseVersion.findMany({
      where: { masterCourseId: id },
      orderBy: { changedAt: "desc" },
      select: { id: true, cycleId: true, before: true, after: true, changedAt: true, changedBy: { select: { firstName: true, lastName: true } } },
    });
    const cycles = await prisma.reviewCycle.findMany({
      where: { id: { in: [...new Set(versions.map((version) => version.cycleId).filter((value): value is string => Boolean(value)))] } },
      select: { id: true, name: true },
    });
    const cycleName = new Map(cycles.map((cycle) => [cycle.id, cycle.name]));
    return NextResponse.json({
      versions: versions.map((version) => ({ ...version, cycle: version.cycleId ? (cycleName.get(version.cycleId) ?? null) : null })),
    });
  } catch (error) {
    console.error("Failed to load a course's history:", error);
    return NextResponse.json({ error: couldNot("load the history") }, { status: 500 });
  }
}
