/**
 * Notification emails.
 *
 * A programme that lands on a Head's or a Dean's desk (submitted, returned,
 * revision requested, reopened) is emailed at once: a return gives the Head
 * three working days, so it can't wait for the morning (sendMoveEmailsNow).
 * Everything else goes out once a day as a summary (sendDailyDigests), which
 * also picks up any move whose own email failed. That keeps the volume inside
 * the Resend free plan (100 a day, 3,000 a month):
 *  - Deans: department submissions and School-stage corrections.
 *  - Admins / Super Admins: submissions handed to Academic Planning.
 *  - HODs/coordinators: review decisions on their bulletins, with remarks.
 *
 * New users get one "you've been added" email when an admin creates them.
 * Admins get a security notice whenever their two-step verification changes.
 */
import prisma from "@/lib/prisma";
import { getSiteUrl } from "@/lib/site-url";
import { PHASE_NAMES, TOTAL_PHASES } from "@/lib/submissions/phases";
import { isEmailConfigured, sendEmail } from "./resend";
import { NOT_IN_ARCHIVED_CYCLE } from "@/lib/cycles/archive";
import { formatDate, formatDateTime } from "@/lib/dates/format";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const SHELL_START = `<!doctype html><html><body style="margin:0;background:#f5f5f5;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0">
<div style="background:#004382;color:#ffffff;padding:16px 24px;font-size:16px;font-weight:700">Academic Bulletin</div>
<div style="padding:24px">`;
export const SHELL_END = `</div></div></body></html>`;

export function button(link: string, label: string): string {
  return `<p style="margin:24px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#004382;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${escapeHtml(label)}</a></p>`;
}

export function renderEmail(opts: {
  heading: string;
  intro: string;
  details: Array<[string, string]>;
  link: string;
  linkLabel: string;
}): { html: string; text: string } {
  const rows = opts.details
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#64748b">${escapeHtml(label)}</td>` +
        `<td style="padding:4px 0;color:#0f172a;font-weight:600">${escapeHtml(value)}</td></tr>`,
    )
    .join("");

  const html = `${SHELL_START}
<h1 style="margin:0 0 12px;font-size:18px;color:#004382">${escapeHtml(opts.heading)}</h1>
<p style="margin:0 0 16px;color:#334155;line-height:1.5">${escapeHtml(opts.intro)}</p>
<table style="border-collapse:collapse;font-size:14px">${rows}</table>
${button(opts.link, opts.linkLabel)}
${SHELL_END}`;

  const text = [
    opts.heading,
    "",
    opts.intro,
    "",
    ...opts.details.map(([label, value]) => `${label}: ${value}`),
    "",
    `${opts.linkLabel}: ${opts.link}`,
  ].join("\n");

  return { html, text };
}

type DigestItem = {
  title: string;
  /** True when the recipient has something to do (e.g. make corrections). */
  needsAction?: boolean;
  lines: string[];
  remarks?: string | null;
  link: string;
  dueAt?: Date | null;
};

function renderDigest(opts: {
  heading: string;
  intro: string;
  items: DigestItem[];
  footer?: string;
  link: string;
  linkLabel: string;
}): { html: string; text: string } {
  const itemsHtml = opts.items
    .map((item) => {
      const remarks = item.remarks?.trim()
        ? `<div style="margin:8px 0 0;padding:10px 12px;background:#f5f5f5;border-radius:6px;color:#0f172a;white-space:pre-wrap">${escapeHtml(item.remarks.trim())}</div>`
        : "";
      return `<div style="padding:14px 0;border-top:1px solid #e2e8f0">
<a href="${escapeHtml(item.link)}" style="font-weight:700;color:#004382;text-decoration:none">${escapeHtml(item.title)}</a>
${item.lines.map((l) => `<div style="color:#475569;font-size:14px;margin-top:2px">${escapeHtml(l)}</div>`).join("")}
${remarks}
</div>`;
    })
    .join("");

  const html = `${SHELL_START}
<h1 style="margin:0 0 12px;font-size:18px;color:#004382">${escapeHtml(opts.heading)}</h1>
<p style="margin:0 0 8px;color:#334155;line-height:1.5">${escapeHtml(opts.intro)}</p>
${itemsHtml}
${opts.footer ? `<p style="margin:16px 0 0;color:#334155">${escapeHtml(opts.footer)}</p>` : ""}
${button(opts.link, opts.linkLabel)}
${SHELL_END}`;

  const text = [
    opts.heading,
    "",
    opts.intro,
    "",
    ...opts.items.flatMap((item) => [
      `- ${item.title}`,
      ...item.lines.map((l) => `  ${l}`),
      ...(item.remarks?.trim() ? [`  Remarks: ${item.remarks.trim()}`] : []),
      `  ${item.link}`,
      "",
    ]),
    ...(opts.footer ? [opts.footer, ""] : []),
    `${opts.linkLabel}: ${opts.link}`,
  ].join("\n");

  return { html, text };
}

// ── Daily summaries ──────────────────────────────────────────────────────────

/** Look back at most this far, so a missed day is caught up but old history isn't. */
const DIGEST_LOOKBACK_DAYS = 7;

const DECISION_LABELS: Record<string, string> = {
  APPROVE: "Approved",
  REJECT: "Revision requested",
  RETURN: "Returned to the previous phase",
  // Stage 3: the Super Administrator's late reopening of a Consolidated programme.
  REOPEN: "Reopened for a late need",
};


export type DigestResult = {
  transitions: number;
  deanEmails: number;
  adminEmails: number;
  hodEmails: number;
  failed: number;
};

/**
 * Sends the daily summary emails for review activity that hasn't been
 * emailed yet, then marks that activity as sent. Safe to run more than
 * once a day: activity is only ever included in one summary.
 */
export async function sendDailyDigests(now = new Date()): Promise<DigestResult> {
  return sendWorkflowEmails(now, null);
}

/**
 * Emails the people a move puts work in front of, the moment it happens
 * (several moves together when a Dean returns several at once). A move that
 * couldn't be emailed to everyone stays unmarked, so the next daily summary
 * has it. Never throws: the move itself is already done.
 */
export async function sendMoveEmailsNow(transitionIds: string[], now = new Date()): Promise<DigestResult | null> {
  if (transitionIds.length === 0) return null;
  try {
    return await sendWorkflowEmails(now, transitionIds);
  } catch (error) {
    console.error("[email] The email about a programme's move wasn't sent; the daily summary will have it:", error);
    return null;
  }
}

/** Whether a move is emailed at once: it puts work on a Head's or a Dean's desk. */
export function isEmailedAtOnce(move: { action: string; toPhase: number }): boolean {
  if (move.action === "SUBMIT") return move.toPhase === 2;
  if (move.action === "RETURN") return move.toPhase <= 2;
  return move.action === "REJECT" || move.action === "REOPEN";
}

/** `only`: just these moves, in the words of an email about now; otherwise the daily summary. */
async function sendWorkflowEmails(now: Date, only: string[] | null): Promise<DigestResult> {
  const result: DigestResult = {
    transitions: 0,
    deanEmails: 0,
    adminEmails: 0,
    hodEmails: 0,
    failed: 0,
  };
  if (!isEmailConfigured()) return result;

  const since = new Date(now.getTime() - DIGEST_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const transitions = await prisma.phaseTransition.findMany({
    // Older code marked sent rows in notifiedAt. This code never sets it but
    // still honours it, so a row emailed between the migration and the deploy
    // isn't emailed again.
    // Nothing from an archived cycle (task A2).
    where: {
      notification: null,
      notifiedAt: null,
      transitionedAt: { gte: since, lte: now },
      submission: NOT_IN_ARCHIVED_CYCLE,
      ...(only && { id: { in: only } }),
    },
    orderBy: { transitionedAt: "asc" },
    select: {
      id: true,
      action: true,
      fromPhase: true,
      toPhase: true,
      remarks: true,
      transitionedAt: true,
      dueAt: true,
      performedById: true,
      performedBy: { select: { firstName: true, lastName: true } },
      submission: {
        select: {
          id: true,
          status: true,
          programmeId: true,
          vettingOfficerId: true,
          programme: {
            select: {
              name: true,
              department: { select: { id: true, name: true, schoolId: true } },
            },
          },
          createdBy: { select: { id: true, email: true, role: true, isActive: true } },
        },
      },
    },
  });
  result.transitions = transitions.length;
  if (transitions.length === 0) return result;

  const site = getSiteUrl();
  const submissionLink = (id: string) => `${site}/submissions/${id}`;
  const actorName = (t: (typeof transitions)[number]) =>
    `${t.performedBy.firstName} ${t.performedBy.lastName}`;
  // An email about one programme names it and opens it.
  const about = (items: DigestItem[]) =>
    items.length === 1 ? items[0].title : `${items.length} programmes`;
  const opens = (items: DigestItem[], link: string, linkLabel: string) =>
    only && items.length === 1 ? { link: items[0].link, linkLabel: "Open the programme" } : { link, linkLabel };

  // Deans: Department -> School hand-offs and work returned to the School.
  // N2: the Dean is copied when Academic Planning requests revision, and
  // (Stage 3) when a Consolidated programme is reopened.
  const schoolActions = transitions.filter(
    (t) =>
      (t.toPhase === 2 && (t.action === "SUBMIT" || t.action === "RETURN")) ||
      ((t.action === "REJECT" || t.action === "REOPEN") && t.fromPhase >= 3 && t.toPhase === 4),
  );
  if (schoolActions.length > 0) {
    const schoolIds = [
      ...new Set(
        schoolActions.map((t) => t.submission.programme.department.schoolId),
      ),
    ];
    const deans = await prisma.user.findMany({
      where: { role: "DEAN", schoolId: { in: schoolIds }, isActive: true },
      select: { id: true, email: true, schoolId: true },
    });
    const byDean = new Map<string, { email: string; items: DigestItem[] }>();

    for (const t of schoolActions) {
      const recipients = deans.filter(
        (dean) =>
          dean.schoolId === t.submission.programme.department.schoolId &&
          dean.id !== t.performedById,
      );
      const returned = t.action === "RETURN";
      const copied = t.action === "REJECT" || t.action === "REOPEN";
      const item: DigestItem = {
        title: t.submission.programme.name,
        lines: [
          copied
            ? t.action === "REOPEN"
              ? `For your information: ${actorName(t)} reopened this Consolidated programme for a late need on ${formatDate(t.transitionedAt)}; the Head of Department has the items`
              : `For your information: Academic Planning (${actorName(t)}) requested revision on ${formatDate(t.transitionedAt)}; the Head of Department has the items`
            : returned
              ? `Returned to the School by ${actorName(t)} on ${formatDate(t.transitionedAt)}`
              : `${t.submission.programme.department.name} · submitted by ${actorName(t)} on ${formatDate(t.transitionedAt)}`,
        ],
        remarks: t.remarks,
        needsAction: !copied,
        link: submissionLink(t.submission.id),
      };
      for (const dean of recipients) {
        const entry = byDean.get(dean.id) ?? { email: dean.email, items: [] };
        entry.items.push(item);
        byDean.set(dean.id, entry);
      }
    }

    for (const { email, items } of byDean.values()) {
      const forReview = items.some((item) => item.needsAction);
      const content = renderDigest({
        heading: forReview ? "Bulletins awaiting School Board review" : "Updates on your school's bulletins",
        intro: forReview
          ? "These bulletins now require action from the School:"
          : "Academic Planning asked these programmes for changes; you are copied. Nothing is needed from you.",
        items,
        ...opens(items, `${site}/submissions`, "Open School submissions"),
      });
      const ok = await sendEmail({
        to: [email],
        subject: only
          ? forReview
            ? `${about(items)}: ready for School Board review`
            : `${about(items)}: revision requested (for your information)`
          : forReview
            ? `Daily summary: ${items.length} item${items.length === 1 ? "" : "s"} for School Board review`
            : "Daily summary: revision requested on your school's bulletins",
        ...content,
      });
      if (ok) result.deanEmails++;
      else result.failed++;
    }
  }

  // Academic Planning: School hand-offs and corrections returned to an
  // Academic Planning-owned phase.
  const academicPlanningActions = transitions.filter(
    (t) =>
      t.toPhase >= 3 &&
      ((t.fromPhase === 2 && ["APPROVE", "SUBMIT"].includes(t.action)) ||
        t.action === "RETURN" ||
        t.action === "SUBMIT"),
  );
  if (academicPlanningActions.length > 0) {
    const [admins, waiting] = await Promise.all([
      prisma.user.findMany({
        where: { role: { in: ["ADMIN", "SUPER_ADMIN"] }, isActive: true },
        select: { id: true, email: true },
      }),
      prisma.submission.count({
        where: { AND: [NOT_IN_ARCHIVED_CYCLE], status: "IN_REVIEW", currentPhase: { gte: 3 } },
      }),
    ]);

    // N1: a programme in an officer's vetting queue goes to that officer (and
    // DAP leadership); one nobody has yet goes to everyone in Academic Planning.
    const superAdmins = new Set(
      (await prisma.user.findMany({ where: { role: "SUPER_ADMIN", isActive: true }, select: { id: true } })).map((person) => person.id),
    );
    for (const admin of admins) {
      const items: DigestItem[] = academicPlanningActions
        .filter((t) => t.performedById !== admin.id)
        .filter((t) => {
          const officer = t.submission.vettingOfficerId;
          return !officer || officer === admin.id || superAdmins.has(admin.id);
        })
        .map((t) => ({
          title: t.submission.programme.name,
          lines: [
            `${t.submission.programme.department.name} · sent by ${actorName(t)} on ${formatDate(t.transitionedAt)}`,
            `Now at phase ${t.toPhase}: ${PHASE_NAMES[t.toPhase] ?? ""}`,
          ],
          remarks: t.remarks,
          needsAction: true,
          link: submissionLink(t.submission.id),
        }));
      if (items.length === 0) continue;
      const content = renderDigest({
        heading: "Bulletins awaiting Academic Planning",
        intro: "These bulletins now require Academic Planning action:",
        items,
        footer: `${waiting} submission${waiting === 1 ? " is" : "s are"} currently with Academic Planning.`,
        link: `${site}/submissions`,
        linkLabel: "Open Academic Planning submissions",
      });
      const ok = await sendEmail({
        to: [admin.email],
        subject: `Daily summary: ${items.length} item${items.length === 1 ? "" : "s"} for Academic Planning`,
        ...content,
      });
      if (ok) result.adminEmails++;
      else result.failed++;
    }
  }

  // ── HODs: review decisions on their department's bulletins ──
  const decisions = transitions.filter((t) => t.action in DECISION_LABELS);
  if (decisions.length > 0) {
    const departmentIds = [
      ...new Set(decisions.map((t) => t.submission.programme.department.id)),
    ];
    const programmeIds = [
      ...new Set(decisions.map((t) => t.submission.programmeId)),
    ];
    const departmentalUsers = await prisma.user.findMany({
      where: {
        isActive: true,
        OR: [
          { role: "HOD", departmentId: { in: departmentIds } },
          {
            role: "PROGRAMME_COORDINATOR",
            programmeAssignments: {
              some: { programmeId: { in: programmeIds } },
            },
          },
        ],
      },
      select: {
        id: true,
        email: true,
        role: true,
        departmentId: true,
        programmeAssignments: { select: { programmeId: true } },
      },
    });

    // Group decisions by recipient. The department's HOD(s) get them; if a
    // department has no active HOD, the HOD who created the submission does.
    const byRecipient = new Map<string, { email: string; items: DigestItem[] }>();
    for (const t of decisions) {
      const deptId = t.submission.programme.department.id;
      let recipients = departmentalUsers.filter(
        (user) =>
          (user.role === "HOD" && user.departmentId === deptId) ||
          (user.role === "PROGRAMME_COORDINATOR" &&
            user.programmeAssignments.some(
              (assignment) =>
                assignment.programmeId === t.submission.programmeId,
            )),
      );
      const creator = t.submission.createdBy;
      if (recipients.length === 0 && creator.role === "HOD" && creator.isActive) {
        recipients = [
          {
            id: creator.id,
            email: creator.email,
            role: creator.role,
            departmentId: deptId,
            programmeAssignments: [],
          },
        ];
      }
      const finalApproval =
        t.action === "APPROVE" && t.toPhase === TOTAL_PHASES;
      const item: DigestItem = {
        title: t.submission.programme.name,
        lines: [
          `${finalApproval ? "Final approval" : DECISION_LABELS[t.action]} by ${actorName(t)} on ${formatDate(t.transitionedAt)}`,
          `Now at phase ${t.toPhase}: ${PHASE_NAMES[t.toPhase] ?? ""}`,
          ...(t.dueAt ? [`Due back by ${formatDate(t.dueAt)}`] : []),
        ],
        remarks: t.remarks,
        link: submissionLink(t.submission.id),
        dueAt: t.dueAt,
        needsAction: t.action === "REJECT" || t.action === "RETURN" || t.action === "REOPEN",
      };
      for (const r of recipients) {
        if (r.id === t.performedById) continue; // don't tell people about their own actions
        const entry = byRecipient.get(r.id) ?? { email: r.email, items: [] };
        entry.items.push(item);
        byRecipient.set(r.id, entry);
      }
    }

    for (const { email, items } of byRecipient.values()) {
      const needsAction = items.some((i) => i.needsAction);
      const content = renderDigest({
        heading: needsAction
          ? "Your bulletin needs changes"
          : "Updates on your bulletin",
        intro: needsAction
          ? "Reviewers have asked for changes. Open the submission to see the remarks, make the changes and resubmit."
          : "Here's what happened to your department's bulletin since the last summary:",
        items,
        ...opens(items, `${site}/submissions/me`, "Open my submission"),
      });
      const due = items.length === 1 && items[0].dueAt ? ` by ${formatDate(items[0].dueAt)}` : "";
      const ok = await sendEmail({
        to: [email],
        subject: only
          ? `${about(items)}: ${needsAction ? `changes needed${due}` : "update"}`
          : needsAction
          ? "Daily summary: changes requested on your bulletin"
          : "Daily summary: updates on your bulletin",
        ...content,
      });
      if (ok) result.hodEmails++;
      else result.failed++;
    }
  }

  // A move not emailed to everyone waits for the daily summary.
  if (only && result.failed > 0) return result;

  // Mark everything in this batch as summarised, including actions nobody
  // needed to hear about, so it isn't picked up again tomorrow. This is kept
  // beside the ledger, whose rows never change.
  await prisma.phaseTransitionNotification.createMany({
    data: transitions.map((t) => ({ transitionId: t.id, notifiedAt: now })),
    skipDuplicates: true,
  });

  return result;
}

// ── New user access ──────────────────────────────────────────────────────────

const ROLE_LABELS: Record<string, string> = {
  LECTURER: "Lecturer",
  COMMITTEE_MEMBER: "Committee Member",
  PRESS: "Babcock Press",
  REGISTRY: "Registry",
  PROGRAMME_COORDINATOR: "Programme Coordinator",
  HOD: "Head of Department",
  DEAN: "Dean",
  ADMIN: "Administrator",
  SUPER_ADMIN: "Super Administrator",
};

/**
 * Tells someone an administrator gave them access. Returns whether the email
 * was sent. Never throws.
 */
export async function sendAccessGrantedEmail(opts: {
  to: string;
  firstName: string;
  role: string;
}): Promise<boolean> {
  if (!isEmailConfigured()) return false;

  const link = `${getSiteUrl()}/login`;
  const content = renderEmail({
    heading: "You've been given access to the Academic Bulletin",
    intro: `Hello ${opts.firstName}, an administrator has added you to the Academic Bulletin system. Sign in with the Google account that uses this email address. There is no password to set up.`,
    details: [
      ["Email", opts.to],
      ["Role", ROLE_LABELS[opts.role] ?? opts.role],
    ],
    link,
    linkLabel: "Sign in with Google",
  });

  return sendEmail({
    to: [opts.to],
    subject: "Your Academic Bulletin access",
    ...content,
  });
}

export type TwoStepNotice =
  | { kind: "enabled" }
  | { kind: "recovery_code_used"; codesLeft: number }
  | { kind: "recovery_codes_renewed" }
  | { kind: "reset" }
  | { kind: "locked" };


/**
 * Tells someone their two-step verification changed, so a change they didn't
 * make doesn't go unnoticed. Returns whether the email was sent. Never throws.
 */
export async function sendTwoStepNoticeEmail(opts: {
  to: string;
  firstName: string;
  notice: TwoStepNotice;
  at?: Date;
}): Promise<boolean> {
  if (!isEmailConfigured()) return false;

  const notTheirs =
    "If this wasn't you, tell a Super Administrator straight away.";
  const { subject, heading, intro } = (() => {
    switch (opts.notice.kind) {
      case "enabled":
        return {
          subject: "Two-step verification is on",
          heading: "Two-step verification is on",
          intro: `Hello ${opts.firstName}, an authenticator app was set up for your Academic Bulletin account. You'll enter a code from it when you sign in. ${notTheirs}`,
        };
      case "recovery_code_used":
        return {
          subject: "A recovery code was used to sign in",
          heading: "A recovery code was used to sign in",
          intro: `Hello ${opts.firstName}, someone signed in to your Academic Bulletin account with one of your recovery codes. You have ${opts.notice.codesLeft} left. ${notTheirs}`,
        };
      case "recovery_codes_renewed":
        return {
          subject: "New recovery codes for your account",
          heading: "You have new recovery codes",
          intro: `Hello ${opts.firstName}, new recovery codes were made for your Academic Bulletin account, and the old ones no longer work. ${notTheirs}`,
        };
      case "reset":
        return {
          subject: "Your two-step verification was reset",
          heading: "Your two-step verification was reset",
          intro: `Hello ${opts.firstName}, Academic Planning reset two-step verification on your Academic Bulletin account. Next time you sign in, you'll set up your authenticator app again. ${notTheirs}`,
        };
      case "locked":
        return {
          subject: "Too many wrong sign-in codes",
          heading: "Too many wrong sign-in codes",
          intro: `Hello ${opts.firstName}, too many wrong codes were entered for your Academic Bulletin account, so code entry is paused for a while. If this wasn't you, someone may know your Google password: change it, then tell a Super Administrator.`,
        };
    }
  })();

  const content = renderEmail({
    heading,
    intro,
    details: [
      ["Account", opts.to],
      ["When", formatDateTime(opts.at ?? new Date())],
    ],
    link: `${getSiteUrl()}/login`,
    linkLabel: "Open the Academic Bulletin",
  });

  return sendEmail({ to: [opts.to], subject, ...content });
}
