/**
 * The simulation email guard (lib/email/guard.ts), the Super Administrator's.
 *   GET  whether it is on, the inbox and the end;
 *   POST { on: false } turns it off; { inbox, until: "YYYY-MM-DD" } turns it on.
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { EMAIL_GUARD_KEY, activeEmailGuard, readGuardInput } from "@/lib/email/guard";
import { isTestSite } from "@/lib/environment";
import prisma from "@/lib/prisma";
import { couldNot } from "@/lib/messages";

export async function GET() {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    return NextResponse.json({ guard: await activeEmailGuard(), testSite: isTestSite() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to read the email guard:", error);
    return NextResponse.json({ error: couldNot("read the email guard") }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    const guard = readGuardInput(body);
    if (typeof guard === "string") return NextResponse.json({ error: guard }, { status: 400 });
    if (guard) {
      await prisma.appSetting.upsert({
        where: { key: EMAIL_GUARD_KEY },
        create: { key: EMAIL_GUARD_KEY, value: guard, updatedById: auth.user.id },
        update: { value: guard, updatedById: auth.user.id },
      });
    } else {
      await prisma.appSetting.deleteMany({ where: { key: EMAIL_GUARD_KEY } });
    }
    await recordActivity({
      actorId: auth.user.id,
      action: guard ? "EMAIL_GUARD_ON" : "EMAIL_GUARD_OFF",
      entityType: "SETTING",
      description: guard
        ? `Turned the simulation email guard on: every email goes to one inbox until ${guard.until.slice(0, 10)}.`
        : "Turned the simulation email guard off: email goes to its real recipients again.",
    });
    return NextResponse.json({ guard: await activeEmailGuard() });
  } catch (error) {
    console.error("Failed to change the email guard:", error);
    return NextResponse.json({ error: couldNot("change the email guard") }, { status: 500 });
  }
}
