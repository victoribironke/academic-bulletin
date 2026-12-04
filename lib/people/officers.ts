/**
 * DAP officers (roster task D1). DAP names the officer in charge of each
 * programme ("Bulletin and programme support"); a programme with none falls
 * back to the officer the roster links to its school. They are named in
 * invitations (D3) and the quick start (H1), get the programme's Ask DAP
 * questions (H6), and receive it in their vetting queue (N1).
 */
import type { Prisma, UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";

export type DapOfficer = { id: string; name: string; email: string; whatsapp: string | null; programmes: string[] };

type Db = Prisma.TransactionClient | typeof prisma;
const OFFICER_ROLES: UserRole[] = ["ADMIN", "SUPER_ADMIN"];
const officerSelect = { id: true, title: true, firstName: true, lastName: true, email: true, whatsapp: true, isActive: true, role: true } as const;
type OfficerRow = { id: string; title: string | null; firstName: string; lastName: string; email: string; whatsapp: string | null; isActive: boolean; role: UserRole };

const shown = (officer: OfficerRow, programmes: string[] = []): DapOfficer => ({
  id: officer.id,
  name: [officer.title, officer.firstName, officer.lastName].filter(Boolean).join(" "),
  email: officer.email,
  whatsapp: officer.whatsapp,
  programmes,
});

/** The school's officer: the first Academic Planning admin the roster links to it. */
async function schoolOfficer(db: Db, schoolId: string | null | undefined): Promise<OfficerRow | null> {
  if (!schoolId) return null;
  return db.user.findFirst({
    where: { role: "ADMIN", isActive: true, schoolId },
    select: officerSelect,
    orderBy: { createdAt: "asc" },
  });
}

/** The one named for the programme, if still an active Academic Planning account. */
const usable = (officer: OfficerRow | null | undefined) => (officer && officer.isActive && OFFICER_ROLES.includes(officer.role) ? officer : null);

export type InboxPerson = { id: string; email: string; firstName: string };

/**
 * Academic Planning as a whole, for work no officer is in charge of: every
 * active Academic Planning admin, else the Super Administrators. DAP,
 * December 4, 2026 (test P-05): with the named officers serving as Heads in
 * the simulation, an Ask DAP question reached no one; it must never go nowhere.
 */
export async function academicPlanningInbox(db: Db = prisma): Promise<InboxPerson[]> {
  const select = { id: true, email: true, firstName: true } as const;
  const orderBy = { createdAt: "asc" } as const;
  const admins = await db.user.findMany({ where: { role: "ADMIN", isActive: true }, select, orderBy });
  if (admins.length > 0) return admins;
  return db.user.findMany({ where: { role: "SUPER_ADMIN", isActive: true }, select, orderBy });
}

/** The officer in charge of a programme: the one named for it, else its school's. */
export async function officerForProgramme(programmeId: string, db: Db = prisma): Promise<DapOfficer | null> {
  const programme = await db.programme.findUnique({
    where: { id: programmeId },
    select: { name: true, dapOfficer: { select: officerSelect }, department: { select: { schoolId: true } } },
  });
  if (!programme) return null;
  const officer = usable(programme.dapOfficer) ?? (await schoolOfficer(db, programme.department.schoolId));
  return officer ? shown(officer, [programme.name]) : null;
}

/** The officer the roster links to a school (when only the school is known). */
export async function dapOfficerFor(schoolId: string | null | undefined): Promise<DapOfficer | null> {
  const officer = await schoolOfficer(prisma, schoolId);
  return officer ? shown(officer) : null;
}

/**
 * Whom a person asks: the officer of each programme they work on (several
 * when their programmes have different officers), each with the programmes
 * they look after. A Head's programmes are their department's, a Dean's
 * their school's, a coordinator's or lecturer's those assigned to them.
 * Academic Planning, Babcock Press and the Registry get none.
 */
export async function dapOfficersForUser(user: {
  role: UserRole;
  schoolId: string | null;
  departmentId: string | null;
  programmeIds: string[];
}): Promise<DapOfficer[]> {
  if (OFFICER_ROLES.includes(user.role) || user.role === "PRESS" || user.role === "REGISTRY") return [];
  const where: Prisma.ProgrammeWhereInput | null =
    user.role === "HOD" && user.departmentId
      ? { departmentId: user.departmentId }
      : user.role === "DEAN" && user.schoolId
        ? { department: { schoolId: user.schoolId } }
        : user.programmeIds.length
          ? { id: { in: user.programmeIds } }
          : null;
  const programmes = where
    ? await prisma.programme.findMany({
        where: { ...where, isHidden: false },
        select: { name: true, dapOfficer: { select: officerSelect }, department: { select: { schoolId: true } } },
        orderBy: { name: "asc" },
      })
    : [];
  if (programmes.length === 0) {
    const officer = await dapOfficerFor(user.schoolId);
    return officer ? [officer] : [];
  }
  const bySchool = new Map<string, OfficerRow | null>();
  const officers = new Map<string, DapOfficer>();
  for (const programme of programmes) {
    let officer = usable(programme.dapOfficer);
    if (!officer) {
      const schoolId = programme.department.schoolId;
      if (!bySchool.has(schoolId)) bySchool.set(schoolId, await schoolOfficer(prisma, schoolId));
      officer = bySchool.get(schoolId) ?? null;
    }
    if (!officer) continue;
    const entry = officers.get(officer.id) ?? shown(officer);
    entry.programmes.push(programme.name);
    officers.set(officer.id, entry);
  }
  return [...officers.values()];
}
