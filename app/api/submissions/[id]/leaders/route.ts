import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { fileKeyFromUrl } from "@/lib/storage";
import { LEADER_ROLE_LABEL, LEADER_TITLES, MAX_LEADER_NAME, isLeaderCapacity, leaderTitleFrom, resolveLeaders } from "@/lib/leaders";
import { leaderEditRights, requireLeaderEdit } from "@/lib/leaders-access";
import { NO_ACCESS, couldNot } from "@/lib/messages";

type RouteParams = { params: Promise<{ id: string }> };

const SCHOOL_LEADER = { id: true, name: true, deanTitle: true, deanName: true, deanImageUrl: true, deanCapacity: true } as const;
const DEPARTMENT_LEADER = { id: true, name: true, hodTitle: true, hodName: true, hodImageUrl: true, hodCapacity: true } as const;

async function draftPlace(id: string) {
  return prisma.submission.findUnique({
    where: { id },
    select: { programme: { select: { department: { select: { ...DEPARTMENT_LEADER, school: { select: SCHOOL_LEADER } } } } } },
  });
}

/** Task E4: the Dean and the Head of Department, as every programme there shows them, and which this person may change. */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }
    const draft = await draftPlace(id);
    if (!draft) return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    const department = draft.programme.department;
    return NextResponse.json({
      leaders: resolveLeaders(department.school, department),
      school: department.school.name,
      department: department.name,
      canEdit: await leaderEditRights(auth.user, id),
    });
  } catch (error) {
    console.error("Failed to load the Dean and Head of Department:", error);
    return NextResponse.json({ error: couldNot("load the Dean and Head of Department") }, { status: 500 });
  }
}

/**
 * PATCH { role: "dean" | "hod", title?, name?, imageUrl?, capacity? }: saved
 * on the school (Dean) or the department (Head), so every programme there
 * shows it. Only the office's holder, Academic Planning and the Super
 * Administrator may change it (DAP, December 3, 2026). Each change is logged
 * with what it replaced, so earlier holders stay on record.
 */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;

    const body = (await request.json().catch(() => ({}))) as { role?: unknown; title?: unknown; name?: unknown; imageUrl?: unknown; capacity?: unknown };
    const role = body.role === "dean" || body.role === "hod" ? body.role : null;
    if (!role) return NextResponse.json({ error: "Say whether this is the Dean or the Head of Department." }, { status: 400 });
    const gate = await requireLeaderEdit(auth.user, id, role);
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: gate.status });

    const changes: Record<string, string | null> = {};
    if (body.title !== undefined) {
      if (body.title === null || body.title === "") changes[`${role}Title`] = null;
      else {
        const title = typeof body.title === "string" ? leaderTitleFrom(body.title) : null;
        if (!title) return NextResponse.json({ error: `Choose the title from the list: ${LEADER_TITLES.join(", ")}.` }, { status: 400 });
        changes[`${role}Title`] = title;
      }
    }
    if (body.name !== undefined) {
      if (body.name !== null && typeof body.name !== "string") return NextResponse.json({ error: "Enter the name as text." }, { status: 400 });
      const name = (body.name ?? "").replace(/\s+/g, " ").trim();
      if (name.length > MAX_LEADER_NAME) return NextResponse.json({ error: `Keep the name to ${MAX_LEADER_NAME} characters.` }, { status: 400 });
      changes[`${role}Name`] = name || null;
    }
    if (body.capacity !== undefined) {
      if (!isLeaderCapacity(body.capacity)) return NextResponse.json({ error: "Choose Substantive or Acting." }, { status: 400 });
      changes[`${role}Capacity`] = body.capacity;
    }
    // Only a photo uploaded to the app (and checked there) can be used.
    if (body.imageUrl === null) changes[`${role}ImageUrl`] = null;
    else if (body.imageUrl !== undefined) {
      if (typeof body.imageUrl !== "string" || !fileKeyFromUrl(body.imageUrl)) return NextResponse.json({ error: "Upload the photo here first." }, { status: 400 });
      changes[`${role}ImageUrl`] = body.imageUrl;
    }

    const draft = await draftPlace(id);
    if (!draft) return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    const department = draft.programme.department;
    const record: Record<string, unknown> = role === "dean" ? department.school : department;
    // Only what actually changes is saved and logged.
    for (const key of Object.keys(changes)) if ((record[key] ?? null) === changes[key]) delete changes[key];
    if (Object.keys(changes).length === 0) {
      return NextResponse.json({ leaders: resolveLeaders(department.school, department) });
    }
    const before = Object.fromEntries(Object.keys(changes).map((key) => [key, (record[key] as string | null) ?? null]));
    const place = role === "dean" ? department.school : department;

    await prisma.$transaction(async (tx) => {
      if (role === "dean") await tx.school.update({ where: { id: department.school.id }, data: changes });
      else await tx.department.update({ where: { id: department.id }, data: changes });
      await recordActivity(
        {
          actorId: auth.user.id,
          action: "LEADER_UPDATED",
          entityType: role === "dean" ? "SCHOOL" : "DEPARTMENT",
          entityId: place.id,
          description: `Updated the ${LEADER_ROLE_LABEL[role]}'s ${Object.keys(changes)
            .map((key) => key.replace(role, "").replace("ImageUrl", "photo").replace("Capacity", "appointment").toLowerCase())
            .join(" and ")} for ${place.name}, from a programme draft.`,
          metadata: { submissionId: id, changes, before },
        },
        tx,
      );
    });
    const updated = await draftPlace(id);
    const after = updated!.programme.department;
    return NextResponse.json({ leaders: resolveLeaders(after.school, after) });
  } catch (error) {
    console.error("Failed to save the Dean or Head of Department:", error);
    return NextResponse.json({ error: couldNot("save the Dean or Head of Department") }, { status: 500 });
  }
}
