import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { couldNot } from "@/lib/messages";

/**
 * GET /api/archive
 *
 * Records deleted into the Archive, newest first, for administrators to
 * review and restore.
 */
export async function GET() {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const records = await prisma.archivedRecord.findMany({
      orderBy: { archivedAt: "desc" },
      take: 500,
      select: {
        id: true,
        entityType: true,
        entityId: true,
        label: true,
        archivedAt: true,
        archivedBy: { select: { firstName: true, lastName: true } },
      },
    });
    return NextResponse.json(records);
  } catch (error) {
    console.error("Failed to list the Archive:", error);
    return NextResponse.json(
      { error: couldNot("load the Archive") },
      { status: 500 },
    );
  }
}
