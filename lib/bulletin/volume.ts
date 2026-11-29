/**
 * Task N5: the whole bulletin and each school's volume in the DAP layout:
 * cover, contents, school and department sections with running headers,
 * credit summaries (W4) and a course index. This file works out the
 * structure; export-pdf.ts and export-docx.ts print it.
 */
import { programmeCreditSummary } from "@/lib/bulletin/course-layout";
import type { BulletinData, BulletinProgramme } from "@/lib/bulletin/generation";

export type VolumeInfo = NonNullable<BulletinData["volume"]>;

export type VolumeDepartment = { department: string; departmentCode: string; programmes: BulletinProgramme[] };
export type VolumeSchool = { school: string; schoolCode: string; departments: VolumeDepartment[] };

const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

/** Schools, their departments and programmes, each in alphabetical order. */
export function volumeSchools(programmes: BulletinProgramme[]): VolumeSchool[] {
  const schools = new Map<string, VolumeSchool>();
  for (const programme of programmes) {
    const school = schools.get(programme.schoolCode) ?? { school: programme.school, schoolCode: programme.schoolCode, departments: [] };
    let department = school.departments.find((item) => item.departmentCode === programme.departmentCode && item.department === programme.department);
    if (!department) {
      department = { department: programme.department, departmentCode: programme.departmentCode, programmes: [] };
      school.departments.push(department);
    }
    department.programmes.push(programme);
    schools.set(programme.schoolCode, school);
  }
  return [...schools.values()]
    .sort((a, b) => byName(a.school, b.school))
    .map((school) => ({
      ...school,
      departments: school.departments
        .sort((a, b) => byName(a.department, b.department))
        .map((department) => ({ ...department, programmes: [...department.programmes].sort((a, b) => byName(a.name, b.name)) })),
    }));
}

/** The programmes in volume order. */
export function volumeProgrammes(schools: VolumeSchool[]): BulletinProgramme[] {
  return schools.flatMap((school) => school.departments.flatMap((department) => department.programmes));
}

export type IndexEntry = { code: string; title: string; units: number; programmes: { id: string; code: string; name: string }[] };

/** Every course in the volume, by code, with the programmes that list it. */
export function courseIndex(programmes: BulletinProgramme[]): IndexEntry[] {
  const entries = new Map<string, IndexEntry>();
  for (const programme of programmes) {
    for (const course of programme.courses) {
      const key = course.code.replace(/\s+/g, " ").trim().toUpperCase();
      const entry = entries.get(key) ?? { code: course.code.trim(), title: course.title, units: course.units, programmes: [] };
      if (!entry.programmes.some((item) => item.id === programme.id)) entry.programmes.push({ id: programme.id, code: programme.code, name: programme.name });
      entries.set(key, entry);
    }
  }
  return [...entries.values()].sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true, sensitivity: "base" }));
}

export const VOLUME_CREDIT_HEADERS = ["Programme", "General Education", "Departmental", "Non-departmental", "Total"];

/** W4 for a school: each programme's credit totals, one row each. */
export function volumeCreditRows(programmes: BulletinProgramme[]): string[][] {
  return programmes.map((programme) => {
    const totals = programmeCreditSummary(programme).totals;
    return [programme.name, String(totals.generalEducation), String(totals.departmental), String(totals.outside), String(totals.total)];
  });
}

/** The volume's data for one school. */
export function schoolVolume(data: BulletinData, schoolCode: string, volume: VolumeInfo): BulletinData | null {
  const programmes = data.programmes.filter((programme) => programme.schoolCode.toUpperCase() === schoolCode.toUpperCase());
  if (programmes.length === 0) return null;
  return {
    ...data,
    level: "school",
    title: programmes[0].school,
    programmes,
    summary: {
      totalProgrammes: programmes.length,
      totalCourses: programmes.reduce((sum, programme) => sum + programme.courses.length, 0),
      totalStaff: programmes.reduce((sum, programme) => sum + programme.staff.length, 0),
    },
    volume: { ...volume, scope: "SCHOOL", school: programmes[0].school },
  };
}
