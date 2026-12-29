import { calendarNow } from "@/lib/clock";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { LIMITED_ROLES, requireApiUser } from "@/lib/api-auth";
import { dapOfficersForUser } from "@/lib/people/officers";
import { formatOpeningDate } from "@/lib/submissions/submission-window";
import { couldNot } from "@/lib/messages";

/**
 * GET /api/help: what the quick start (task H1) needs beyond the steps: the
 * DAP officers for the person's programmes (name, email, WhatsApp, and which
 * programmes each looks after; D1), the general
 * help contact, and when "Submit to School" opens in the current cycle.
 */
export async function GET() {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: LIMITED_ROLES });
    if (!auth.ok) return auth.response;
    const [officers, cycle] = await Promise.all([
      dapOfficersForUser(auth.user),
      prisma.reviewCycle.findFirst({
        where: { isActive: true, archivedAt: null },
        select: { name: true, submissionsOpenAt: true },
        orderBy: { startedAt: "desc" },
      }),
    ]);
    return NextResponse.json({
      officer: officers[0] ?? null,
      officers,
      generalHelp: process.env.INVITATION_HELP_CONTACT?.trim() || null,
      cycle: cycle?.name ?? null,
      submitOpens:
        cycle?.submissionsOpenAt && cycle.submissionsOpenAt > (await calendarNow())
          ? formatOpeningDate(cycle.submissionsOpenAt)
          : null,
    });
  } catch (error) {
    console.error("Failed to load help details:", error);
    return NextResponse.json({ error: couldNot("load help details") }, { status: 500 });
  }
}
