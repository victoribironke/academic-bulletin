import { NextResponse } from "next/server";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { takeRateLimit } from "@/lib/rate-limit";
import { runTitleFitChecks, titleFitQueue } from "@/lib/checks/title-fit";
import { ASSISTANT_UNAVAILABLE } from "@/lib/assistant";
import { NO_ACCESS, couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export const maxDuration = 60;

/**
 * Task F5 (rule V9): whether each course description fits its title.
 * GET says how many descriptions wait to be checked for their text as it is
 * now; POST checks up to 30 of them with the AI and stores each answer. The
 * readiness panel then lists any that may not fit, as "Please check".
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    return NextResponse.json({ waiting: (await titleFitQueue(id)).length });
  } catch (error) {
    console.error("Failed to count descriptions to check:", error);
    return NextResponse.json({ error: couldNot("count the descriptions") }, { status: 500 });
  }
}

export async function POST(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    const archived = await refuseIfArchived(id);
    if (archived) return archived;
    const limit = await takeRateLimit("titleFit", auth.user.id);
    if (!limit.ok) {
      return NextResponse.json(
        { error: `Wait ${limit.retryAfterSeconds} seconds before checking again.` },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
    const result = await runTitleFitChecks(id);
    if (result.unavailable && result.judged === 0) {
      return NextResponse.json({ error: ASSISTANT_UNAVAILABLE, ...result }, { status: 503 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to check descriptions against titles:", error);
    return NextResponse.json({ error: couldNot("check the descriptions") }, { status: 500 });
  }
}
