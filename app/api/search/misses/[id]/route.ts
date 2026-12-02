import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** PATCH /api/search/misses/[id] { handled } - Task K7: DAP dealt with a failed search (or reopens it). */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { handled?: unknown };
    if (typeof body.handled !== "boolean") return NextResponse.json({ error: "Say whether it is dealt with." }, { status: 400 });
    const found = await prisma.searchMiss.findUnique({ where: { id }, select: { id: true } });
    if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const miss = await prisma.searchMiss.update({ where: { id }, data: { handledAt: body.handled ? new Date() : null } });
    return NextResponse.json({ id: miss.id, handledAt: miss.handledAt?.toISOString() ?? null });
  } catch (error) {
    console.error("Failed to update a failed search:", error);
    return NextResponse.json({ error: couldNot("update it") }, { status: 500 });
  }
}
