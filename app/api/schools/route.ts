import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { couldNot } from "@/lib/messages";

// GET /api/schools - List all schools
export async function GET() {
  try {
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;

    const schools = await prisma.school.findMany({
      include: {
        _count: {
          select: { departments: true },
        },
      },
      orderBy: { name: "asc" },
    });

    return NextResponse.json(schools);
  } catch (error) {
    console.error("Failed to fetch schools:", error);
    return NextResponse.json(
      { error: couldNot("load schools") },
      { status: 500 }
    );
  }
}

// POST /api/schools - Create a new school
export async function POST(request: NextRequest) {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;

    const body = await request.json();
    const { name, code, description } = body;

    if (!name || !code) {
      return NextResponse.json(
        { error: "Name and code are required" },
        { status: 400 }
      );
    }

    // Basic HTML sanitization to prevent XSS
    const sanitize = (str: string) => str?.replace(/<[^>]*>?/gm, "");

    const school = await prisma.school.create({
      data: {
        name: sanitize(name),
        code: sanitize(code).toUpperCase(),
        description: description ? sanitize(description) : description,
      },
    });
    await recordActivity({
      actorId: auth.user.id,
      action: "SCHOOL_CREATED",
      entityType: "SCHOOL",
      entityId: school.id,
      description: `Created the ${school.name} school.`,
    });

    return NextResponse.json(school, { status: 201 });
  } catch (error: unknown) {
    console.error("Failed to create school:", error);

    // Handle unique constraint violation
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "A school with this name or code already exists" },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: couldNot("create school") },
      { status: 500 }
    );
  }
}
