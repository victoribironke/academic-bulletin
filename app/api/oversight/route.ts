import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { oversight } from "@/lib/oversight/oversight";
import { couldNot } from "@/lib/messages";

/** GET /api/oversight - the Super Administrator's Home: what needs them today, and a signal per area of the cycle. */
export async function GET() {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    return NextResponse.json(await oversight());
  } catch (error) {
    console.error("Failed to build Oversight:", error);
    return NextResponse.json({ error: couldNot("load Oversight") }, { status: 500 });
  }
}
