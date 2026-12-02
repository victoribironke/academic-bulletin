/**
 * "View as" (DAP, December 2, 2026; lib/view-as.ts). The Super
 * Administrator only, always as themselves even while viewing:
 *   GET  whom they are viewing as, and the people they can view;
 *   POST { userId } starts or switches the view; { userId: null } stops it.
 * Every start, switch and stop is in the Activity Log.
 */
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { lookupApiUser, MFA_REQUIRED_RESPONSE, resolveViewAs } from "@/lib/api-auth";
import { getRoleDisplayName } from "@/lib/auth";
import { recordActivity } from "@/lib/activity-log";
import { signViewAs } from "@/lib/view-as";
import { VIEW_AS_COOKIE, VIEW_AS_HOURS } from "@/lib/view-as-names";
import { NOT_SIGNED_IN, NO_ACCESS, couldNot } from "@/lib/messages";

const PERSON_SELECT = {
  id: true,
  title: true,
  firstName: true,
  lastName: true,
  role: true,
  isActive: true,
  school: { select: { name: true } },
  department: { select: { name: true } },
} as const;

type Person = {
  title: string | null;
  firstName: string;
  lastName: string;
  role: Parameters<typeof getRoleDisplayName>[0];
  school: { name: string } | null;
  department: { name: string } | null;
};

const nameOf = (person: Pick<Person, "title" | "firstName" | "lastName">) =>
  [person.title, person.firstName, person.lastName].filter(Boolean).join(" ");

const describe = (person: Person & { id: string }) => ({
  id: person.id,
  name: nameOf(person),
  role: person.role,
  roleLabel: getRoleDisplayName(person.role),
  unit: person.department?.name ?? person.school?.name ?? null,
});

/** The person actually signed in, who must be the Super Administrator. */
async function director() {
  const lookup = await lookupApiUser({ ignoreViewAs: true });
  if (!lookup.user) {
    return {
      response:
        lookup.reason === "mfa_required"
          ? NextResponse.json(MFA_REQUIRED_RESPONSE, { status: 401 })
          : NextResponse.json({ error: NOT_SIGNED_IN }, { status: 401 }),
    };
  }
  if (lookup.user.role !== "SUPER_ADMIN") return { response: NextResponse.json({ error: NO_ACCESS }, { status: 403 }) };
  return { user: lookup.user };
}

export async function GET() {
  try {
    const gate = await director();
    if (!gate.user) return gate.response;
    const view = await resolveViewAs(gate.user);
    const [active, people] = await Promise.all([
      view ? prisma.user.findUnique({ where: { id: view.targetId }, select: PERSON_SELECT }) : Promise.resolve(null),
      prisma.user.findMany({
        where: { isActive: true, role: { not: "SUPER_ADMIN" } },
        select: PERSON_SELECT,
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      }),
    ]);
    return NextResponse.json(
      {
        active: active ? describe(active) : null,
        expiresAt: view?.expiresAt.toISOString() ?? null,
        people: people.map(describe),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Failed to load view as:", error);
    return NextResponse.json({ error: couldNot("load the people you can view as") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const gate = await director();
    if (!gate.user) return gate.response;
    const body = (await request.json().catch(() => ({}))) as { userId?: unknown };
    const userId = typeof body.userId === "string" && body.userId.trim() ? body.userId.trim() : null;
    if (body.userId !== null && userId === null) {
      return NextResponse.json({ error: "Choose a person to view the site as." }, { status: 400 });
    }
    const current = await resolveViewAs(gate.user);
    const previous = current
      ? await prisma.user.findUnique({ where: { id: current.targetId }, select: PERSON_SELECT })
      : null;

    if (userId === null) {
      const response = NextResponse.json({ active: null });
      response.cookies.delete(VIEW_AS_COOKIE);
      if (previous && current) {
        await recordActivity({
          actorId: gate.user.id,
          action: "VIEW_AS_STOPPED",
          entityType: "USER",
          entityId: current.targetId,
          description: `Stopped viewing the site as ${nameOf(previous)} (${getRoleDisplayName(previous.role)}).`,
        });
      }
      return response;
    }

    if (userId === gate.user.id) {
      return NextResponse.json({ error: "You already see the site as yourself." }, { status: 400 });
    }
    const target = await prisma.user.findUnique({ where: { id: userId }, select: PERSON_SELECT });
    if (!target || !target.isActive) {
      return NextResponse.json({ error: "That person isn't an active user." }, { status: 404 });
    }
    if (target.role === "SUPER_ADMIN") {
      return NextResponse.json({ error: "Another Super Administrator's view can't be opened." }, { status: 403 });
    }
    const signed = signViewAs(gate.user.id, target.id);
    if (!signed) {
      return NextResponse.json({ error: "View as isn't available: the site has no signing secret." }, { status: 503 });
    }
    const response = NextResponse.json({ active: describe(target), expiresAt: signed.expires.toISOString() });
    response.cookies.set(VIEW_AS_COOKIE, signed.value, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: VIEW_AS_HOURS * 60 * 60,
    });
    const role = getRoleDisplayName(target.role);
    await recordActivity({
      actorId: gate.user.id,
      action: previous ? "VIEW_AS_SWITCHED" : "VIEW_AS_STARTED",
      entityType: "USER",
      entityId: target.id,
      description: previous
        ? `Switched from viewing the site as ${nameOf(previous)} to ${nameOf(target)} (${role}), read-only.`
        : `Viewed the site as ${nameOf(target)} (${role}), read-only.`,
    });
    return response;
  } catch (error) {
    console.error("Failed to change view as:", error);
    return NextResponse.json({ error: couldNot("change whom you are viewing as") }, { status: 500 });
  }
}
