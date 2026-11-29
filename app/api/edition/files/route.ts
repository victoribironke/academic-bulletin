import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { EDITION_ROLES, EditionError, uploadEditionFile } from "@/lib/edition/edition";
import { readUploadForm } from "@/lib/images/photo-upload";
import { couldNot } from "@/lib/messages";
import { calendarNow } from "@/lib/clock";

/**
 * POST (multipart: file, kind, round, note, overrideReason): a file of the
 * edition, a PDF of up to 60 MB: the Senate minutes (DAP), a proof or the
 * final proof, or a published file (Babcock Press).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(EDITION_ROLES);
    if (!auth.ok) return auth.response;
    const form = await readUploadForm(request);
    const file = form?.get("file");
    if (!form || !file || typeof file === "string") return NextResponse.json({ error: "Choose a PDF file." }, { status: 400 });
    const saved = await uploadEditionFile(auth.user, {
      kind: form.get("kind"),
      round: form.get("round"),
      note: form.get("note"),
      overrideReason: form.get("overrideReason"),
      file,
    }, await calendarNow());
    return NextResponse.json(saved, { status: 201 });
  } catch (error) {
    if (error instanceof EditionError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("Failed to upload an edition file:", error);
    return NextResponse.json({ error: couldNot("upload the file") }, { status: 500 });
  }
}
