import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { EDITION_ROLES, EditionError, readEditionFile } from "@/lib/edition/edition";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** GET: one file of the edition, to whoever's desk may read that kind. */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const auth = await requireApiUser(EDITION_ROLES);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const file = await readEditionFile(auth.user, id);
    const name = file.name.replace(/[^\w .()-]+/g, "") || "file.pdf";
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(file.data.length),
        "Content-Disposition": `inline; filename="${name}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    if (error instanceof EditionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to read an edition file:", error);
    return NextResponse.json({ error: couldNot("read the file") }, { status: 500 });
  }
}
