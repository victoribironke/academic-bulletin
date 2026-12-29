/**
 * Saving Course Details (user-friendliness review, December 2026). What a
 * person types is compared with what the server last had, so text typed
 * while a save is on its way is never taken for saved; the server's reason
 * is shown when it refuses; and a copy stays on the device until the save
 * goes through. Shared by Course Details and the lecturer's My Courses.
 */
import { TRY_AGAIN } from "@/lib/messages";

export type DescriptionText = {
  learningOutcomes: string[];
  courseContent: string;
  /** Left out where the person can't write it (a lecturer): the server keeps what it has. */
  labWork?: string;
  entrepreneurialAspect?: string;
};

export type DescriptionSaveResult =
  | { ok: true; saved: Record<string, unknown> | null }
  /** `retry`: worth sending again as it is (the connection or the server failed). */
  | { ok: false; retry: boolean; message: string };

const outcomesToSend = (outcomes: string[]) => outcomes.map((item) => item.trim()).filter(Boolean);

/** The text as one string: equal when saving it would change nothing. */
export function descriptionPrint(text: DescriptionText): string {
  return JSON.stringify([
    outcomesToSend(text.learningOutcomes),
    text.courseContent.trim(),
    text.labWork?.trim() ?? null,
    text.entrepreneurialAspect?.trim() ?? null,
  ]);
}

/** Sends one course's text. Never throws. */
export async function sendDescription(courseId: string, text: DescriptionText): Promise<DescriptionSaveResult> {
  let res: Response;
  try {
    res = await fetch(`/api/courses/${courseId}/description`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...text, learningOutcomes: outcomesToSend(text.learningOutcomes) }),
    });
  } catch {
    return { ok: false, retry: true, message: "The site couldn't be reached." };
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok) return { ok: true, saved: body };
  const reason = typeof body?.error === "string" ? body.error.trim() : "";
  return {
    ok: false,
    retry: res.status >= 500 || res.status === 408 || res.status === 429,
    message: reason || TRY_AGAIN,
  };
}

/** What stays on the device until the text is saved. */
export type DeviceCopy = {
  text: DescriptionText;
  /** The server's text when this typing began, to see whether it changed since. */
  base: string;
  at: string;
};

/** Per person, so someone else signing in on the same computer never sees it. */
export function deviceCopyKey(userId: string, courseId: string): string {
  return `course-details-draft:${userId}:${courseId}`;
}

export function readDeviceCopy(key: string): DeviceCopy | null {
  try {
    const copy = JSON.parse(localStorage.getItem(key) ?? "null") as DeviceCopy | null;
    if (!copy || typeof copy.base !== "string" || typeof copy.at !== "string") return null;
    if (typeof copy.text?.courseContent !== "string" || !Array.isArray(copy.text.learningOutcomes)) return null;
    if (!copy.text.learningOutcomes.every((item) => typeof item === "string")) return null;
    return copy;
  } catch {
    return null;
  }
}

/** False when the device wouldn't keep it (storage full or switched off). */
export function writeDeviceCopy(key: string, copy: DeviceCopy): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(copy));
    return true;
  } catch {
    return false;
  }
}

export function removeDeviceCopy(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing was kept, so there is nothing to remove.
  }
}

/**
 * On opening the page: put the copy back (the server hasn't changed since),
 * ask the person (it has), or drop it (the server already has this text).
 */
export function deviceCopyDecision(copy: DeviceCopy, serverPrint: string): "restore" | "ask" | "drop" {
  if (descriptionPrint(copy.text) === serverPrint) return "drop";
  return copy.base === serverPrint ? "restore" : "ask";
}
