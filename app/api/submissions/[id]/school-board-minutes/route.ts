import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { readUploadForm } from "@/lib/images/photo-upload";
import { getFile, putFile } from "@/lib/storage";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { loadPhaseOwners } from "@/lib/submissions/phase-owners";
import { getWorkflowAccess } from "@/lib/submissions/workflow";
import {
  MINUTES_MAX_BYTES,
  SCHOOL_BOARD_PHASE,
  isMinutesKeyFor,
  looksLikePdf,
  minutesKeyFor,
} from "@/lib/submissions/school-board";
import { NO_ACCESS, couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Task D6: the School Board minutes behind a Dean's approval (optional).
 *
 * POST (multipart, field "file"): whoever may approve the programme at School
 * Board Harmonisation uploads the minutes as a PDF of up to 10 MB, before
 * approving. Returns the key to send with the approval.
 *
 * GET ?transition=<id>: whoever may see the programme reads the minutes of
 * that approval.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(["DEAN", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    const archived = await refuseIfArchived(id);
    if (archived) return archived;
    const submission = await prisma.submission.findUnique({ where: { id }, select: { currentPhase: true, status: true } });
    if (!submission) return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    const access = getWorkflowAccess({
      role: auth.user.role,
      userId: auth.user.id,
      currentPhase: submission.currentPhase,
      currentStatus: submission.status,
      owners: await loadPhaseOwners(),
    });
    if (submission.currentPhase !== SCHOOL_BOARD_PHASE || !access.actions.includes("APPROVE")) {
      return NextResponse.json({ error: "Minutes are uploaded when approving at School Board Harmonisation." }, { status: 403 });
    }

    const form = await readUploadForm(request);
    const file = form?.get("file");
    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "Choose the minutes as a PDF file." }, { status: 400 });
    }
    if (file.size > MINUTES_MAX_BYTES) {
      return NextResponse.json({ error: "The minutes are larger than 10 MB. Upload a smaller PDF." }, { status: 413 });
    }
    const data = Buffer.from(await file.arrayBuffer());
    if (!looksLikePdf(data)) {
      return NextResponse.json({ error: "The minutes must be a PDF file." }, { status: 400 });
    }
    const key = minutesKeyFor(id);
    await putFile(key, data, "application/pdf");
    return NextResponse.json({ minutesFileKey: key, name: file.name.slice(0, 120) }, { status: 201 });
  } catch (error) {
    console.error("Failed to upload School Board minutes:", error);
    return NextResponse.json({ error: couldNot("upload the minutes") }, { status: 500 });
  }
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    const transitionId = new URL(request.url).searchParams.get("transition") ?? "";
    const transition = await prisma.phaseTransition.findFirst({
      where: { id: transitionId, submissionId: id },
      select: { minutesFileKey: true },
    });
    if (!transition?.minutesFileKey || !isMinutesKeyFor(id, transition.minutesFileKey)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const file = await getFile(transition.minutesFileKey);
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(file.data.length),
        "Content-Disposition": 'inline; filename="school-board-minutes.pdf"',
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    console.error("Failed to read School Board minutes:", error);
    return NextResponse.json({ error: couldNot("read the minutes") }, { status: 500 });
  }
}
