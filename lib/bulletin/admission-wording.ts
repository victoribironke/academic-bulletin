/**
 * Rule W13: the university-wide admission wording, from the Academic Policy
 * (Admissions; Admission Through Transfer and Direct Entry). Every
 * programme's Admission section opens with it, filled in and locked; the
 * Head of Department adds only the programme's own subjects and
 * requirements. Rule V7: Direct Entry and Transfer wording differ from UTME.
 * Since November 30, 2026 (R1) the texts are the policy's own sentences, in
 * its order, with only its bullets joined into sentences.
 */

export type AdmissionRoute = "utme" | "directEntry" | "transfer";

export const UNIVERSITY_ADMISSION: Record<AdmissionRoute, { title: string; text: string }> = {
  utme: {
    title: "UTME",
    text:
      "Applicants seeking admission into Babcock University at the 100-level shall: submit three satisfactory letters of recommendation to the Admissions Office; present original copies of all credentials for verification at the time of enrolment; and meet the following academic qualifications: a minimum of five (5) credit-level passes (grade C6 or higher) in WASSCE, GCE O’Level, NECO, or NABTEB, obtained in one or two sittings, including English Language (compulsory for all programmes) and Mathematics (required for programmes in Sciences, Engineering, Social Sciences, Business, Management, and Law); an acceptable score in the Unified Tertiary Matriculation Examination (UTME) administered by JAMB; fulfill programme-specific entry requirements approved by Senate; and undergo further screening by Babcock University, even after meeting UTME criteria, to determine suitability.",
  },
  directEntry: {
    title: "Direct Entry",
    text:
      "Direct Entry candidates must submit full transcripts and apply through JAMB Direct Entry. Acceptable qualifications include: OND, HND, NCE, A-Levels (Cambridge, IJMB, JUPEB, or equivalents). Depending on qualifications, students may be placed at 100 or 200 level. Direct Entry does not involve course-by-course credit transfer; placement is determined by entry qualification.",
  },
  transfer: {
    title: "Transfer",
    text:
      "Prospective transfer students shall follow the same application process as regular applicants and must submit an official transcript of completed coursework (whether credit earned or not) and a letter of recommendation from their current institution. Transfer credits shall be evaluated on a course-by-course basis and may count toward degree requirements, but shall not be computed in GPA. Only courses comparable to Babcock offerings will be accepted. Minimum acceptable grade: “C” on a 4-point scale, OR 2.0 on a 4-point scale, OR 2.5 on a 5-point scale. Applicant’s overall CGPA must equal at least a “C” average. A maximum of 84 credits may be accepted from two-year programmes (community colleges/diplomas). All transfer students must complete at least three years of residency at Babcock University before graduation. Applicants dismissed from other institutions for academic or disciplinary reasons or currently on probation are not eligible. All transfer students shall complete applicable prerequisite courses for the 200-level General Education requirements.",
  },
};

const comparable = (text: string | null | undefined) =>
  (text ?? "").replace(/<[^>]*>/g, " ").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Rule V7: the Direct Entry and Transfer requirements mustn't repeat the UTME
 * wording. Returns what to fix, one sentence each.
 */
export function admissionWordingProblems(fields: {
  utmeRequirements?: string | null;
  directEntryRequirements?: string | null;
  transferRequirements?: string | null;
}): string[] {
  const utme = comparable(fields.utmeRequirements);
  if (!utme) return [];
  const problems: string[] = [];
  if (comparable(fields.directEntryRequirements) === utme) {
    problems.push("The Direct Entry requirements repeat the UTME wording; say what Direct Entry candidates need instead.");
  }
  if (comparable(fields.transferRequirements) === utme) {
    problems.push("The Transfer requirements repeat the UTME wording; say what transfer students need instead.");
  }
  return problems;
}
