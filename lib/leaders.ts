/**
 * Task E4: the Dean's title, name and photo are kept once on the school, and
 * the Head of Department's on the department, so changing a photo once
 * updates every programme there. Task Q4: the line printed under each photo.
 *
 * DAP, December 3, 2026: the record is the only source. Drafts no longer keep
 * their own copies of the photos (the last ones were copied onto the records
 * by the leader_profiles migration). The title is chosen from a fixed list,
 * and each record says whether the appointment is substantive or acting.
 */
export type LeaderCapacity = "SUBSTANTIVE" | "ACTING";
export type Leader = { title: string | null; name: string | null; imageUrl: string | null; capacity: LeaderCapacity };
export type Leaders = { dean: Leader; hod: Leader };
export type LeaderRole = keyof Leaders;

export const LEADER_ROLE_LABEL: Record<LeaderRole, string> = { dean: "Dean", hod: "Head of Department" };

/** DAP's list (December 3, 2026), with Engr., which records already use. */
export const LEADER_TITLES = ["Mr.", "Mrs.", "Miss", "Dr.", "Prof.", "Engr."] as const;
export type LeaderTitle = (typeof LEADER_TITLES)[number];

export const LEADER_CAPACITIES: { value: LeaderCapacity; label: string }[] = [
  { value: "SUBSTANTIVE", label: "Substantive" },
  { value: "ACTING", label: "Acting" },
];

export const MAX_LEADER_NAME = 120;

const clean = (value: string | null | undefined) => {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text || null;
};

/** "prof", "PROF." and "Prof." all read as "Prof."; anything off the list is null. */
export function leaderTitleFrom(value: string): LeaderTitle | null {
  const key = value.trim().replace(/\.$/, "").toLowerCase();
  return LEADER_TITLES.find((title) => title.replace(/\.$/, "").toLowerCase() === key) ?? null;
}

export function isLeaderCapacity(value: unknown): value is LeaderCapacity {
  return value === "SUBSTANTIVE" || value === "ACTING";
}

type SchoolRecord = { deanTitle?: string | null; deanName?: string | null; deanImageUrl?: string | null; deanCapacity?: LeaderCapacity | null };
type DepartmentRecord = { hodTitle?: string | null; hodName?: string | null; hodImageUrl?: string | null; hodCapacity?: LeaderCapacity | null };

export function resolveLeaders(school: SchoolRecord | null | undefined, department: DepartmentRecord | null | undefined): Leaders {
  return {
    dean: {
      title: clean(school?.deanTitle),
      name: clean(school?.deanName),
      imageUrl: clean(school?.deanImageUrl),
      capacity: school?.deanCapacity === "ACTING" ? "ACTING" : "SUBSTANTIVE",
    },
    hod: {
      title: clean(department?.hodTitle),
      name: clean(department?.hodName),
      imageUrl: clean(department?.hodImageUrl),
      capacity: department?.hodCapacity === "ACTING" ? "ACTING" : "SUBSTANTIVE",
    },
  };
}

/** "Dean" or "Acting Dean"; "Head of Department" or "Acting Head of Department". */
export function leaderRoleLabel(role: LeaderRole, leader?: Pick<Leader, "capacity"> | null): string {
  return leader?.capacity === "ACTING" ? `Acting ${LEADER_ROLE_LABEL[role]}` : LEADER_ROLE_LABEL[role];
}

/** Q4: "Prof. Jane Doe" (or nothing yet). */
export function leaderName(leader: Pick<Leader, "title" | "name">): string | null {
  const name = [leader.title, leader.name].filter(Boolean).join(" ");
  return leader.name ? name : null;
}

/** V6: what is still missing, in words, e.g. "the Dean's title and photo". */
export function leaderGaps(leaders: Leaders, roles: LeaderRole[] = ["dean", "hod"]): string[] {
  const gaps: string[] = [];
  for (const role of roles) {
    const leader = leaders[role];
    const missing = [!leader.title && "title", !leader.name && "name", !leader.imageUrl && "photo"].filter(Boolean) as string[];
    if (missing.length === 0) continue;
    const words = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
    gaps.push(`the ${LEADER_ROLE_LABEL[role]}'s ${words}`);
  }
  return gaps;
}
