/**
 * Specialisations inside one programme (DAP, December 3, 2026): Medical
 * Laboratory Science, Music, English Studies and others offer specialisations
 * within a single programme. The Head names them on Course Structure; each
 * course row is common to the whole programme or belongs to one
 * specialisation. A student takes the common courses and those of one
 * specialisation, so each specialisation is its own path through the
 * programme: totals, semester loads and the 70/30 share are counted per path,
 * and no course is counted twice.
 *
 * Client and server.
 */
export type SpecialisationRef = { id: string; name: string };

export const MAX_SPECIALISATIONS = 12;
export const MAX_SPECIALISATION_NAME = 80;

/** "Chemical  pathology " reads as "Chemical pathology"; empty or too long is null. */
export function cleanSpecialisationName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  return name && name.length <= MAX_SPECIALISATION_NAME ? name : null;
}

export type SpecialisationPath<T> = {
  /** Null for a programme without specialisations: one path, every course. */
  id: string | null;
  name: string | null;
  courses: T[];
};

/** The courses a student of each specialisation takes: the common ones and their own. */
export function specialisationPaths<T extends { specialisationId?: string | null }>(
  courses: T[],
  specialisations: SpecialisationRef[] | null | undefined,
): SpecialisationPath<T>[] {
  if (!specialisations?.length) return [{ id: null, name: null, courses }];
  return specialisations.map((item) => ({
    id: item.id,
    name: item.name,
    courses: courses.filter((course) => !course.specialisationId || course.specialisationId === item.id),
  }));
}

/** "For Haematology, " before a finding that holds for one path only. */
export function pathPrefix(path: { name: string | null }): string {
  return path.name ? `For the ${path.name} specialisation, ` : "";
}
