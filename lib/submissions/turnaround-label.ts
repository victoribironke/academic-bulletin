/**
 * Task D7: the small countdown on a revision item: "Due Wednesday,
 * February 24, 2027 · 2 days left", "Due today" or "Overdue". Safe for the
 * browser; days are counted to the end of the due day.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export function turnaroundLabel(dueAt: string | Date, now: Date = new Date()): { text: string; overdue: boolean; soon: boolean } {
  const due = new Date(dueAt);
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Lagos",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(due);
  const left = due.getTime() - now.getTime();
  if (left < 0) return { text: `Was due ${date} · overdue`, overdue: true, soon: true };
  const days = Math.floor(left / DAY_MS);
  if (days === 0) return { text: `Due today, ${date}`, overdue: false, soon: true };
  return { text: `Due ${date} · ${days} day${days === 1 ? "" : "s"} left`, overdue: false, soon: days <= 1 };
}
