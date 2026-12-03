/**
 * The simulation email guard (DAP, December 3, 2026). While DAP's staff
 * simulate Heads on the live site, every email the site sends goes to one
 * inbox the Super Administrator names instead of the real Deans and Heads,
 * until the end date (or until it is switched off). Each message says who it
 * would have reached. Server only.
 */
import prisma from "@/lib/prisma";
import type { EmailMessage } from "@/lib/email/resend";

export const EMAIL_GUARD_KEY = "email:simulation-guard";

export type EmailGuard = { inbox: string; until: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The guard while it is on, else null. */
export async function activeEmailGuard(now = new Date()): Promise<EmailGuard | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: EMAIL_GUARD_KEY }, select: { value: true } });
  const value = row?.value as Partial<EmailGuard> | null | undefined;
  if (!value || typeof value.inbox !== "string" || typeof value.until !== "string") return null;
  if (!EMAIL.test(value.inbox) || Number.isNaN(Date.parse(value.until)) || new Date(value.until) <= now) return null;
  return { inbox: value.inbox, until: value.until };
}

export function readGuardInput(input: Record<string, unknown>, now = new Date()): EmailGuard | null | string {
  if (input.on === false) return null;
  const inbox = typeof input.inbox === "string" ? input.inbox.trim() : "";
  if (!EMAIL.test(inbox)) return "Give the inbox every email should go to.";
  const day = typeof input.until === "string" ? input.until.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "Give the last day of the simulation.";
  // To the end of that day in Lagos (UTC+1).
  const until = new Date(`${day}T23:59:59+01:00`);
  if (Number.isNaN(until.getTime()) || until <= now) return "The last day must be today or later.";
  if (until.getTime() - now.getTime() > 31 * 24 * 60 * 60 * 1000) return "Keep it to a month at most.";
  return { inbox, until: until.toISOString() };
}

/** The message as the guard sends it: to the guard's inbox, saying who it would have reached. */
export function guardedEmail(message: EmailMessage, guard: EmailGuard, escape: (text: string) => string): EmailMessage {
  const wouldHaveReached = message.to.join(", ") || "nobody";
  return {
    ...message,
    to: [guard.inbox],
    subject: `[SIMULATION] ${message.subject}`,
    text: `Held by the simulation email guard on the live site. Without it this would have gone to: ${wouldHaveReached}\n\n${message.text}`,
    html:
      `<p style="padding:8px;background:#fef3c7;border:1px solid #f59e0b">` +
      `Held by the simulation email guard on the live site. Without it this would have gone to: ${escape(wouldHaveReached)}</p>` +
      message.html,
  };
}
