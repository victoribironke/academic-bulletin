import { NextRequest, NextResponse } from "next/server";
import { fileUrl, putFile } from "@/lib/storage";
import { checkProfessionalImage } from "@/lib/grace";
import { getApiUser } from "@/lib/api-auth";
import { requireLeaderEdit } from "@/lib/leaders-access";
import { NOT_SIGNED_IN } from "@/lib/messages";
import { aiRateLimitResponse } from "@/lib/rate-limit";
import {
  checkPhotoUpload,
  PHOTO_TOO_LARGE,
  photoRequestTooLarge,
  readUploadForm,
} from "@/lib/images/photo-upload";
import { couldNot } from "@/lib/messages";

// The photo check calls Gemini, which can take a while.
export const maxDuration = 60;

interface RouteParams {
  params: Promise<{ id: string }>;
}

// POST /api/submissions/[id]/image - Upload a dean or HOD image
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;

    const user = await getApiUser();
    if (!user) return NextResponse.json({ error: NOT_SIGNED_IN }, { status: 401 });

    if (photoRequestTooLarge(request)) {
      return NextResponse.json({ error: PHOTO_TOO_LARGE }, { status: 413 });
    }
    const formData = await readUploadForm(request);
    if (!formData) {
      return NextResponse.json({ error: "The upload couldn't be read." }, { status: 400 });
    }

    const role = formData.get("role"); // "dean" or "hod"
    if (role !== "dean" && role !== "hod") {
      return NextResponse.json(
        { error: "role must be 'dean' or 'hod'" },
        { status: 400 },
      );
    }
    // DAP, December 3, 2026: the office's holder, Academic Planning or the Super Administrator.
    const gate = await requireLeaderEdit(user, id, role);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.message }, { status: gate.status });
    }

    // A non-image is refused here, before it costs an AI review.
    const checked = await checkPhotoUpload(formData.get("image"), { portrait: true });
    if (!checked.ok) {
      return NextResponse.json({ error: checked.error }, { status: checked.status });
    }
    const { optimized } = checked.photo;

    // The photo review is an AI call; it's limited per person.
    const limited = await aiRateLimitResponse("imageReview", user.id);
    if (limited) return limited;

    const imageCheck = await checkProfessionalImage(checked.photo);
    if (!imageCheck.ok) {
      return NextResponse.json(
        { error: imageCheck.message },
        { status: imageCheck.status },
      );
    }

    // Kept with the school or department whose record it is; a new name each
    // time, so the photo earlier copies and snapshots show stays as it was.
    const owner = role === "dean" ? `schools/${gate.place.schoolId}` : `departments/${gate.place.departmentId}`;
    const filePath = `leaders/${owner}/${role}-${Date.now()}.${optimized.extension}`;

    try {
      await putFile(filePath, optimized.buffer, optimized.contentType);
    } catch (uploadError) {
      console.error("Photo upload error:", uploadError);
      return NextResponse.json({ error: "Upload failed" }, { status: 500 });
    }

    const imageUrl = fileUrl(filePath);

    return NextResponse.json({
      imageUrl,
      optimization: {
        originalBytes: optimized.originalBytes,
        storedBytes: optimized.storedBytes,
        width: optimized.width,
        height: optimized.height,
      },
    });
  } catch (error) {
    console.error("Image upload failed:", error);
    return NextResponse.json(
      { error: couldNot("upload image") },
      { status: 500 },
    );
  }
}
