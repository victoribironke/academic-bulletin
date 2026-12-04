export type StaffEntryRow = {
  title?: string;
  gender?: string;
  surname?: string;
  firstName?: string;
  middleName?: string | null;
  highestQualification?: string;
  academicRank?: string;
  email?: string | null;
  type?: string;
};

type StaffName = { email?: string | null; surname?: string | null; firstName?: string | null; middleName?: string | null };

const keyPart = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * DAP, December 3, 2026: one entry per person in a department's Staff
 * Directory. Two entries are the same person when they share an email, or
 * the same surname, first name and middle name (case and spacing aside). The
 * Staff Directory, the API and the bulk upload all use these keys, and the
 * database holds the same rule (staff_department_email_key and
 * staff_department_name_key).
 *
 * UAT simulation, December 4, 2026: a name typed without the middle name is
 * the same person as the entry with one ("Otuza, Evans" and "Otuza, Evans
 * Chima"), while two different middle names are two people. These are the
 * keys an entry is known by; a new entry is checked with staffDuplicateProbes.
 */
export function staffDuplicateKeys(staff: StaffName): string[] {
  const keys: string[] = [];
  const email = keyPart(staff.email);
  if (email) keys.push(`email:${email}`);
  const surname = keyPart(staff.surname);
  const firstName = keyPart(staff.firstName);
  if (surname && firstName) {
    const middle = keyPart(staff.middleName);
    keys.push(`name:${[surname, firstName, middle].join("|")}`);
    keys.push(`${middle ? "with-middle" : "no-middle"}:${surname}|${firstName}`);
  }
  return keys;
}

/**
 * The keys a new or changed entry is checked with, against the
 * staffDuplicateKeys of the entries already there: its email, its full name,
 * and, by surname and first name, any entry with no middle name; with no
 * middle name of its own, any entry at all.
 */
export function staffDuplicateProbes(staff: StaffName): string[] {
  const keys: string[] = [];
  const email = keyPart(staff.email);
  if (email) keys.push(`email:${email}`);
  const surname = keyPart(staff.surname);
  const firstName = keyPart(staff.firstName);
  if (surname && firstName) {
    const middle = keyPart(staff.middleName);
    keys.push(`name:${[surname, firstName, middle].join("|")}`);
    keys.push(`no-middle:${surname}|${firstName}`);
    if (!middle) keys.push(`with-middle:${surname}|${firstName}`);
  }
  return keys;
}

export type StaffEntryValidationError = {
  rowIndex: number;
  message: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateStaffEntryRows(
  rows: StaffEntryRow[],
): StaffEntryValidationError[] {
  const errors: StaffEntryValidationError[] = [];
  const seen = new Map<string, number>();

  rows.forEach((row, rowIndex) => {
    const missing: string[] = [];
    if (!row.title?.trim()) missing.push("title");
    if (!row.surname?.trim()) missing.push("surname");
    if (!row.firstName?.trim()) missing.push("first name");
    if (!row.gender?.trim()) missing.push("gender");
    if (!row.highestQualification?.trim()) missing.push("highest qualification");
    if (!row.academicRank?.trim()) {
      missing.push(row.type === "NON_ACADEMIC" ? "job title" : "academic rank");
    }

    if (missing.length > 0) {
      errors.push({
        rowIndex,
        message: `Row ${rowIndex + 1}: complete ${missing.join(", ")}.`,
      });
    }
    if (row.email?.trim() && !EMAIL_PATTERN.test(row.email.trim())) {
      errors.push({
        rowIndex,
        message: `Row ${rowIndex + 1}: enter a valid email address.`,
      });
    }
    // One entry per person (DAP, December 3, 2026).
    const repeated = staffDuplicateProbes(row)
      .map((key) => seen.get(key))
      .find((earlier) => earlier !== undefined);
    if (repeated !== undefined) {
      errors.push({
        rowIndex,
        message: `Row ${rowIndex + 1}: ${[row.surname, row.firstName].filter(Boolean).join(" ")} is already in row ${repeated + 1}; keep one entry per person.`,
      });
    }
    for (const key of staffDuplicateKeys(row)) if (!seen.has(key)) seen.set(key, rowIndex);
  });

  return errors;
}
