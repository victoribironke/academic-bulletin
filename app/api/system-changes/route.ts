/**
 * System-wide changes, the Super Administrator's alone (lib/system-changes.ts).
 * POST { action, schoolId?, departmentId?, includeTestRecords?, ... }:
 *   GE_PREVIEW / GE_APPLY            bring General Education up to date
 *   MARK_COMPUTING                   mark the School of Computing's programmes
 *   ADD_PREVIEW / ADD_APPLY          { masterCourseId, level?, semester?, status? }
 *   REMOVE_PREVIEW / REMOVE_APPLY    { code, reason, confirm: "DELETE" }
 *   RESET_PREVIEW / RESET_APPLY      { programmeIds, reason, confirm: "DELETE" }
 *   TEST_CYCLE_PREVIEW / TEST_CYCLE_APPLY  { cycleId, reason, confirm: "DELETE" }
 * Every apply is preceded by its preview on the page, and every draft changed is logged.
 */
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { deleteConfirmationMatches } from "@/lib/archive";
import {
  SystemChangeError,
  applyAdd,
  applyGeneralEducation,
  applyRemove,
  applyRemoveTestCycle,
  applyReset,
  markComputingProgrammes,
  previewAdd,
  previewGeneralEducation,
  previewRemove,
  previewReset,
  previewTestCycles,
  readFilter,
} from "@/lib/system-changes";
import { couldNot } from "@/lib/messages";

// Many drafts change in one request.
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    const filter = readFilter(body);
    try {
      switch (body.action) {
        case "GE_PREVIEW":
          return NextResponse.json(await previewGeneralEducation(filter));
        case "GE_APPLY":
          return NextResponse.json(await applyGeneralEducation(auth.user, filter));
        case "MARK_COMPUTING":
          return NextResponse.json(await markComputingProgrammes(auth.user));
        case "ADD_PREVIEW":
          return NextResponse.json(await previewAdd(filter, body));
        case "ADD_APPLY":
          return NextResponse.json(await applyAdd(auth.user, filter, body));
        case "REMOVE_PREVIEW":
          return NextResponse.json(await previewRemove(filter, body));
        case "REMOVE_APPLY":
          // Q7: a removal is confirmed by typing DELETE.
          if (!deleteConfirmationMatches(typeof body.confirm === "string" ? body.confirm : null)) {
            return NextResponse.json({ error: "Type DELETE to confirm removing the course from these drafts.", code: "CONFIRMATION_REQUIRED" }, { status: 400 });
          }
          return NextResponse.json(await applyRemove(auth.user, filter, body));
        case "RESET_PREVIEW":
          return NextResponse.json(await previewReset(body));
        case "RESET_APPLY":
          // Q7: a reset is confirmed by typing DELETE.
          if (!deleteConfirmationMatches(typeof body.confirm === "string" ? body.confirm : null)) {
            return NextResponse.json({ error: "Type DELETE to confirm resetting these drafts.", code: "CONFIRMATION_REQUIRED" }, { status: 400 });
          }
          return NextResponse.json(await applyReset(auth.user, body));
        case "TEST_CYCLE_PREVIEW":
          return NextResponse.json(await previewTestCycles());
        case "TEST_CYCLE_APPLY":
          // Q7: removing a test cycle is confirmed by typing DELETE.
          if (!deleteConfirmationMatches(typeof body.confirm === "string" ? body.confirm : null)) {
            return NextResponse.json({ error: "Type DELETE to confirm removing this test cycle.", code: "CONFIRMATION_REQUIRED" }, { status: 400 });
          }
          return NextResponse.json(await applyRemoveTestCycle(auth.user, body));
        default:
          return NextResponse.json({ error: "Unknown change." }, { status: 400 });
      }
    } catch (error) {
      if (error instanceof SystemChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  } catch (error) {
    console.error("Failed to make the system-wide change:", error);
    return NextResponse.json({ error: couldNot("make the change") }, { status: 500 });
  }
}
