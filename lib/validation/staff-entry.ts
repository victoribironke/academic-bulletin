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

/**
 * DAP, December 3, 2026: one entry per person in a department's Staff
 * Directory. Two entries are the same person when they share an email, or
 * the same surname, first name and middle name (case and spacing aside). The
 * Staff Directory, the API and the bulk upload all use these keys, and the
 * database holds the same rule (staff_department_email_key and
 * staff_department_name_key).
 */
export function staffDuplicateKeys(staff: { email?: string | null; surname?: string | null; firstName?: string | null; middleName?: string | null }): string[] {
  const part = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const keys: string[] = [];
  const email = part(staff.email);
  if (email) keys.push(`email:${email}`);
  if (part(staff.surname) && part(staff.firstName)) keys.push(`name:${[part(staff.surname), part(staff.firstName), part(staff.middleName)].join("|")}`);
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
    const repeated = staffDuplicateKeys(row)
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
