/**
 * Task D6: to approve a programme at School Board Harmonisation, the Dean
 * records the School Board meeting date and its minute reference; uploading
 * the minutes (a PDF) is optional. These show in the programme's history.
 *
 * The minutes are kept in the storage bucket under school-board-minutes/,
 * read only through the programme (whoever may see the programme may read
 * them), never through the general file address.
 */
import { randomBytes } from "node:crypto";
import { dateKeyAt, formatLongDate, isDateKey } from "@/lib/calendar/dates";

export const SCHOOL_BOARD_PHASE = 2;
export const MINUTES_PREFIX = "school-board-minutes/";
export const MINUTES_MAX_BYTES = 10 * 1024 * 1024;
export const MINUTE_REFERENCE_MAX = 200;
/** A meeting older than this is almost certainly a typing mistake. */
const OLDEST_MEETING_DAYS = 366;

export type SchoolBoardRecord = { meetingDate: string; reference: string; minutesFileKey: string | null };

/** The storage key for a programme's uploaded minutes. */
export function minutesKeyFor(submissionId: string): string {
  return `${MINUTES_PREFIX}${submissionId}/${Date.now()}-${randomBytes(6).toString("hex")}.pdf`;
}

/** True for a key this programme's upload route made. */
export function isMinutesKeyFor(submissionId: string, key: unknown): key is string {
  return (
    typeof key === "string" &&
    key.startsWith(`${MINUTES_PREFIX}${submissionId}/`) &&
    /^school-board-minutes\/[A-Za-z0-9_-]+\/\d+-[0-9a-f]{12}\.pdf$/.test(key)
  );
}

/** True for any stored School Board minutes (kept out of the general file route). */
export function isMinutesKey(key: string): boolean {
  return key.startsWith(MINUTES_PREFIX);
}

/** A PDF starts with "%PDF-". */
export function looksLikePdf(data: Uint8Array): boolean {
  return data.length > 5 && Buffer.from(data.subarray(0, 5)).toString("latin1") === "%PDF-";
}

/**
 * Reads the School Board record sent with an approval. Returns the record, or
 * the message to show.
 */
export function readSchoolBoardRecord(
  body: Record<string, unknown>,
  submissionId: string,
  now: Date,
): { ok: true; record: SchoolBoardRecord } | { ok: false; message: string } {
  const meetingDate = typeof body.meetingDate === "string" ? body.meetingDate.trim() : "";
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  if (!isDateKey(meetingDate)) {
    return { ok: false, message: "Enter the date of the School Board meeting that approved this programme." };
  }
  const today = dateKeyAt(now);
  if (meetingDate > today) {
    return { ok: false, message: `The School Board meeting date can't be after today (${formatLongDate(today)}).` };
  }
  const oldest = new Date(now.getTime() - OLDEST_MEETING_DAYS * 86_400_000);
  if (meetingDate < dateKeyAt(oldest)) {
    return { ok: false, message: "That meeting date is more than a year ago. Check the date of the School Board meeting." };
  }
  if (!reference || reference.length > MINUTE_REFERENCE_MAX) {
    return { ok: false, message: `Enter the School Board minute reference (up to ${MINUTE_REFERENCE_MAX} characters).` };
  }
  const file = body.minutesFileKey;
  if (file !== undefined && file !== null && file !== "" && !isMinutesKeyFor(submissionId, file)) {
    return { ok: false, message: "The uploaded minutes don't belong to this programme. Upload them again." };
  }
  return { ok: true, record: { meetingDate, reference, minutesFileKey: isMinutesKeyFor(submissionId, file) ? file : null } };
}

/** "School Board meeting of Thursday, February 18, 2027, minute SB/2027/04." */
export function describeSchoolBoardRecord(record: { meetingDate: Date | string | null; reference: string | null }): string | null {
  if (!record.meetingDate) return null;
  const key = typeof record.meetingDate === "string" ? record.meetingDate.slice(0, 10) : record.meetingDate.toISOString().slice(0, 10);
  return `School Board meeting of ${formatLongDate(key)}${record.reference ? `, minute ${record.reference}` : ""}.`;
}
