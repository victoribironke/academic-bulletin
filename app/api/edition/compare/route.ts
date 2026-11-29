import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { EDITION_ROLES, EditionError, compareForUser } from "@/lib/edition/edition";
import { couldNot } from "@/lib/messages";

/**
 * N7: the approved master against the text as it stands. Every difference
 * is listed with the Senate amendment or correction behind it; one with
 * none is counted as unauthorised, and the final proof can't be signed off.
 */
export async function GET() {
  try {
    const auth = await requireApiUser(EDITION_ROLES);
    if (!auth.ok) return auth.response;
    return NextResponse.json(await compareForUser(auth.user));
  } catch (error) {
    if (error instanceof EditionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to compare the edition:", error);
    return NextResponse.json({ error: couldNot("compare the texts") }, { status: 500 });
  }
}
