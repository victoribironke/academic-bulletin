import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { workflowHistoryConflict } from "@/lib/submissions/workflow-history";
import {
  archiveRecord,
  deleteBlockers,
  inUseResponse,
  requireDeleteConfirmation,
} from "@/lib/archive";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/schools/[id] - Get a single school
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;

    const { id } = await params;

    const school = await prisma.school.findUnique({
      where: { id },
      include: {
        departments: {
          include: {
            _count: {
              select: { programmes: true },
            },
          },
        },
        _count: {
          select: { departments: true, users: true },
        },
      },
    });

    if (!school) {
      return NextResponse.json({ error: "School not found" }, { status: 404 });
    }

    return NextResponse.json(school);
  } catch (error) {
    console.error("Failed to fetch school:", error);
    return NextResponse.json(
      { error: couldNot("load school") },
      { status: 500 }
    );
  }
}

// PUT /api/schools/[id] - Update a school
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const body = await request.json();
    const { name, code, description } = body;
    // DAP, December 2, 2026: the college the school belongs to (empty: none).
    const collegeName =
      body.collegeName === undefined ? undefined : typeof body.collegeName === "string" && body.collegeName.trim() ? body.collegeName.trim().slice(0, 120) : null;

    const school = await prisma.school.update({
      where: { id },
      data: {
        ...(name && { name }),
        ...(code && { code: code.toUpperCase() }),
        ...(description !== undefined && { description }),
        ...(collegeName !== undefined && { collegeName }),
      },
    });
    await recordActivity({
      actorId: auth.user.id,
      action: "SCHOOL_UPDATED",
      entityType: "SCHOOL",
      entityId: id,
      description: `Updated the ${school.name} school.`,
    });

    return NextResponse.json(school);
  } catch (error: unknown) {
    console.error("Failed to update school:", error);

    if (error && typeof error === "object" && "code" in error) {
      if (error.code === "P2025") {
        return NextResponse.json(
          { error: "School not found" },
          { status: 404 }
        );
      }
      if (error.code === "P2002") {
        return NextResponse.json(
          { error: "A school with this name or code already exists" },
          { status: 409 }
        );
      }
    }

    return NextResponse.json(
      { error: couldNot("update school") },
      { status: 500 }
    );
  }
}

// DELETE /api/schools/[id] - Delete a school
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const record = await prisma.school.findUnique({ where: { id } });
    if (!record) {
      return NextResponse.json({ error: "School not found" }, { status: 404 });
    }

    // The workflow ledger of any bulletin that has moved is permanent.
    const conflict = await workflowHistoryConflict({ schoolId: id });
    if (conflict) return conflict;
    const blockers = await deleteBlockers("SCHOOL", id);
    if (blockers.length) return inUseResponse("school", blockers);
    const unconfirmed = await requireDeleteConfirmation(request, "school");
    if (unconfirmed) return unconfirmed;

    await prisma.$transaction(async (tx) => {
      await recordActivity(
        {
          actorId: auth.user.id,
          action: "SCHOOL_DELETED",
          entityType: "SCHOOL",
          entityId: id,
          description: `Deleted the school ${record.name}. It can be restored from the Archive.`,
        },
        tx,
      );
      await archiveRecord(tx, {
        entityType: "SCHOOL",
        entityId: id,
        label: record.name,
        data: record,
        actorId: auth.user.id,
      });
      await tx.school.delete({ where: { id } });
    });

    return NextResponse.json({ success: true, archived: true });
  } catch (error: unknown) {
    console.error("Failed to delete school:", error);
    return NextResponse.json(
      { error: couldNot("delete school") },
      { status: 500 },
    );
  }
}
