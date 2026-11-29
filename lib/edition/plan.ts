/**
 * Task C7: re-plan Babcock Press's phases from the Senate vote.
 *
 * Copy-Editing (Phase 7), Typesetting and Proofs (Phase 8) and Digital
 * Publication (Phase 9) share the working days from the working day after the
 * vote to the publication date (Wednesday, June 30, 2027, which never moves)
 * in the ratio 1 to 1.5 to 1.5, with at least 2 working days each: 13 days
 * gives 3, 5 and 5; 8 days gives 2, 3 and 3. With fewer than 6 working days
 * DAP and Babcock Press are alerted at once.
 *
 * Browser-safe: no database here.
 */
import { type DateKey, type WorkingCalendar, addDays, isWorkingDay } from "@/lib/calendar/dates";

export const PRESS_PHASES = [7, 8, 9] as const;
/** Each Press phase gets at least this many working days. */
export const MIN_PRESS_DAYS = 2;
/** Below this, DAP and Babcock Press are alerted (3 phases x 2 days). */
export const ALERT_BELOW_DAYS = PRESS_PHASES.length * MIN_PRESS_DAYS;

export type PressPhasePlan = { phase: 7 | 8 | 9; opensAt: DateKey; dueAt: DateKey; workingDays: number };

export type PressPlan = {
  /** The vote's date and the first working day after it. */
  voteDate: DateKey;
  startsOn: DateKey;
  publicationDue: DateKey;
  /** Working days from startsOn to publicationDue, both included. */
  workingDays: number;
  phases: PressPhasePlan[];
  /** True when fewer than 6 working days remain: alert DAP and Babcock Press. */
  short: boolean;
  /** How many working days short of 6 (0 when not short). */
  shortBy: number;
};

/** The working days from `from` to `to`, both included, in order. */
export function workingDaysFrom(from: DateKey, to: DateKey, calendar: WorkingCalendar): DateKey[] {
  const days: DateKey[] = [];
  for (let key = from; key <= to; key = addDays(key, 1)) {
    if (isWorkingDay(key, calendar)) days.push(key);
  }
  return days;
}

/** The first working day after `date` (looking up to a year ahead). */
export function nextWorkingDay(date: DateKey, calendar: WorkingCalendar): DateKey {
  let key = addDays(date, 1);
  for (let step = 0; step < 366 && !isWorkingDay(key, calendar); step += 1) key = addDays(key, 1);
  return key;
}

/**
 * How many of `total` working days each Press phase gets, in the ratio 1 to
 * 1.5 to 1.5 with at least 2 each. With fewer than 6 days the phases share
 * what there is, at least 1 each where there are 3 days; with fewer than 3
 * they overlap on the days left (worked out by the caller).
 */
export function shareWorkingDays(total: number): [number, number, number] {
  if (total >= ALERT_BELOW_DAYS) {
    const copy = Math.max(MIN_PRESS_DAYS, Math.floor(total / 4));
    const rest = total - copy;
    return [copy, Math.ceil(rest / 2), Math.floor(rest / 2)];
  }
  if (total >= 3) {
    const copy = Math.max(1, Math.floor(total / 4));
    const rest = total - copy;
    return [copy, Math.ceil(rest / 2), Math.floor(rest / 2)];
  }
  return [0, 0, 0];
}

/**
 * The Press phases' dates for a Senate vote on `voteDate`, ending on
 * `publicationDue`. Fewer than 3 working days left: every phase opens on the
 * next working day (or the publication date, if that is earlier) and is due
 * on the publication date.
 */
export function planPressPhases(voteDate: DateKey, publicationDue: DateKey, calendar: WorkingCalendar): PressPlan {
  const startsOn = nextWorkingDay(voteDate, calendar);
  const days = workingDaysFrom(startsOn, publicationDue, calendar);
  const total = days.length;
  const short = total < ALERT_BELOW_DAYS;
  const shares = shareWorkingDays(total);
  let phases: PressPhasePlan[];
  if (shares[0] === 0) {
    const opensAt = startsOn <= publicationDue ? startsOn : publicationDue;
    phases = PRESS_PHASES.map((phase) => ({ phase, opensAt, dueAt: publicationDue, workingDays: total }));
  } else {
    let index = 0;
    phases = PRESS_PHASES.map((phase, position) => {
      const span = days.slice(index, index + shares[position]);
      index += shares[position];
      return { phase, opensAt: span[0], dueAt: span[span.length - 1], workingDays: span.length };
    });
    // The publication date never moves: Digital Publication is due on it.
    phases[2] = { ...phases[2], dueAt: publicationDue };
  }
  return {
    voteDate,
    startsOn,
    publicationDue,
    workingDays: total,
    phases,
    short,
    shortBy: short ? ALERT_BELOW_DAYS - total : 0,
  };
}
