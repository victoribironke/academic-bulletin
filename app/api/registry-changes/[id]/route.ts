import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { RegistryChangeError, decideRegistryChange } from "@/lib/courses/registry-changes";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * PATCH /api/registry-changes/[id] { decision: "APPROVE" | "DECLINE", response }
 * Task B12: Academic Planning decides. An approved change is applied, kept
 * as a version for the cycle, and reaches every open draft that uses the
 * course; the affected Heads are told the next morning.
 */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { decision?: unknown; response?: unknown };
    return NextResponse.json(await decideRegistryChange(auth.user, id, body));
  } catch (error) {
    if (error instanceof RegistryChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to decide a Catalogue change:", error);
    return NextResponse.json({ error: couldNot("decide the request") }, { status: 500 });
  }
}
