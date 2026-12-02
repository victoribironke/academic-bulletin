import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { SUMMARY_RECIPIENTS_KEY, readRecipients, sendWeeklySummary } from "@/lib/oversight/weekly-summary";
import { couldNot } from "@/lib/messages";

export const maxDuration = 60;

/**
 * Task L2: the weekly summary for the Deputy Director (who handles the AVP's tasks).
 * PUT { recipients: [...] } sets who gets it (babcock.edu.ng addresses).
 * POST sends this week's summary now (it then isn't sent again on Monday).
 */
export async function PUT(request: Request) {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { recipients?: unknown };
    const read = readRecipients(body.recipients);
    if (!read.ok) return NextResponse.json({ error: read.message }, { status: 400 });
    await prisma.appSetting.upsert({
      where: { key: SUMMARY_RECIPIENTS_KEY },
      create: { key: SUMMARY_RECIPIENTS_KEY, value: read.emails, updatedById: auth.user.id },
      update: { value: read.emails, updatedById: auth.user.id },
    });
    await recordActivity({
      actorId: auth.user.id,
      action: "WEEKLY_SUMMARY_RECIPIENTS_CHANGED",
      entityType: "SYSTEM",
      entityId: null,
      description: `Set the weekly summary to go to ${read.emails.length} ${read.emails.length === 1 ? "person" : "people"}.`,
    });
    return NextResponse.json({ recipients: read.emails });
  } catch (error) {
    console.error("Failed to set the weekly summary's recipients:", error);
    return NextResponse.json({ error: couldNot("save the recipients") }, { status: 500 });
  }
}

export async function POST() {
  try {
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const result = await sendWeeklySummary(new Date(), { force: true });
    if (result.skipped) return NextResponse.json({ error: `Not sent: ${result.skipped}.`, ...result }, { status: 409 });
    await recordActivity({
      actorId: auth.user.id,
      action: "WEEKLY_SUMMARY_SENT",
      entityType: "SYSTEM",
      entityId: null,
      description: `Sent this week's summary to ${result.sent} of ${result.recipients} ${result.recipients === 1 ? "person" : "people"}.`,
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to send the weekly summary:", error);
    return NextResponse.json({ error: couldNot("send the summary") }, { status: 500 });
  }
}
