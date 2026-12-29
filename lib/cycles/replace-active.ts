import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

/**
 * Making a cycle active closes the one that is active now: departments can no
 * longer work in it. The request must name that cycle (`replaces`: its id), so
 * nobody closes a running cycle without having been told. Answers 409 with
 * the cycle's name otherwise, and null when it may go ahead.
 */
export async function refuseToReplaceActiveCycle(replaces: unknown, exceptId?: string): Promise<NextResponse | null> {
  const active = await prisma.reviewCycle.findFirst({
    where: { isActive: true, archivedAt: null, ...(exceptId && { id: { not: exceptId } }) },
    select: { id: true, name: true },
  });
  if (!active || replaces === active.id) return null;
  return NextResponse.json(
    {
      error: `${active.name} is active now, and only one cycle can be. Confirm that it should close first.`,
      code: "CLOSES_ACTIVE_CYCLE",
      active,
    },
    { status: 409 },
  );
}
