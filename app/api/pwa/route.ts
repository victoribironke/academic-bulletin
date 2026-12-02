import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { currentBuild, pwaEnabled, setPwaEnabled } from "@/lib/pwa";
import { couldNot } from "@/lib/messages";

/** GET /api/pwa - whether the installable app is on, and the build that is live. */
export async function GET() {
  try {
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    return NextResponse.json({ enabled: await pwaEnabled(), build: currentBuild() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to read the installable app's switch:", error);
    return NextResponse.json({ error: couldNot("read the app's settings") }, { status: 500 });
  }
}

/** POST /api/pwa { enabled } - the Super Administrator turns the installable app on or off. */
export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { enabled?: unknown };
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "Say whether the app is on or off." }, { status: 400 });
    const enabled = await setPwaEnabled(body.enabled, auth.user.id);
    await recordActivity({
      actorId: auth.user.id,
      action: enabled ? "PWA_ENABLED" : "PWA_DISABLED",
      entityType: "SETTING",
      description: enabled ? "Turned the installable app on." : "Turned the installable app off: each device removes it on its next visit.",
    });
    return NextResponse.json({ enabled });
  } catch (error) {
    console.error("Failed to change the installable app's switch:", error);
    return NextResponse.json({ error: couldNot("change the app's settings") }, { status: 500 });
  }
}
