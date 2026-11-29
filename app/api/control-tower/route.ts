import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { controlTower } from "@/lib/oversight/control-tower";
import { summaryDetails, summaryRecipients } from "@/lib/oversight/weekly-summary";
import { couldNot } from "@/lib/messages";

export const maxDuration = 60;

/** GET /api/control-tower - Task L2: Academic Planning's view of the whole cycle, with the weekly summary's settings. */
export async function GET() {
  try {
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const tower = await controlTower();
    const [recipients, last] = await Promise.all([
      summaryRecipients(),
      prisma.weeklySummary.findFirst({ orderBy: { weekOf: "desc" }, select: { weekOf: true, sentAt: true, sent: true, recipients: true } }),
    ]);
    return NextResponse.json({
      tower,
      summary: {
        recipients,
        last: last ? { weekOf: last.weekOf.toISOString().slice(0, 10), sentAt: last.sentAt.toISOString(), sent: last.sent, recipients: last.recipients } : null,
        preview: summaryDetails(tower),
      },
    });
  } catch (error) {
    console.error("Failed to load the control tower:", error);
    return NextResponse.json({ error: couldNot("load the control tower") }, { status: 500 });
  }
}
