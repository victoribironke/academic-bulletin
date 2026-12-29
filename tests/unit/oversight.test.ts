import { describe, expect, it } from "vitest";
import { type DraftCourse, type DraftData, runRules } from "@/lib/checks/rules";
import { schoolChecks, type SchoolProgrammeInput } from "@/lib/oversight/school-checks";
import {
  REVISION_TURNAROUND_WORKING_DAYS,
  RevisionError,
  addWorkingDays,
  lateReturnBlock,
  readRevisionItems,
  turnaroundDue,
} from "@/lib/submissions/revision-items";
import { isMinutesKey, isMinutesKeyFor, looksLikePdf, minutesKeyFor, readSchoolBoardRecord } from "@/lib/submissions/school-board";
import { turnaroundLabel } from "@/lib/submissions/turnaround-label";
import { titleFitHash, longEnoughToJudge } from "@/lib/checks/title-fit";
import { missQuery, readSynonymGroup } from "@/lib/search/misses";
import { alternativesOf, tsQueryOf } from "@/lib/search/normalise";
import { readRecipients, weekOf } from "@/lib/oversight/weekly-summary";
import type { CycleCalendar } from "@/lib/calendar/desk";

// Release R3 (Oversight): the parts that need no database.

const words = (count: number, seed = "topic") => Array.from({ length: count }, (_, index) => `${seed}${index}`).join(" ");

describe("D7: revision items and the Head's turnaround", () => {
  it("needs at least one item, each with a known section, a field and what should change", () => {
    expect(() => readRevisionItems([])).toThrow(RevisionError);
    expect(() => readRevisionItems([{ section: "nowhere", field: "Mission", note: "Rewrite it please." }])).toThrow(/choose the section/);
    expect(() => readRevisionItems([{ section: "overview", field: "", note: "Rewrite it please." }])).toThrow(/name the field/);
    expect(() => readRevisionItems([{ section: "overview", field: "Mission", note: "ok" }])).toThrow(/what should change/);
    expect(readRevisionItems([{ section: "overview", field: "  Mission  statement ", note: " Shorter, please. " }])).toEqual([
      { section: "overview", field: "Mission statement", note: "Shorter, please." },
    ]);
  });

  it("counts working days only: a return on Friday, February 19, 2027 is due Wednesday, February 24", () => {
    const weekdays = { workingWeek: ["MON", "TUE", "WED", "THU", "FRI"] as const, holidays: [], breaks: [] };
    expect(addWorkingDays("2027-02-19", REVISION_TURNAROUND_WORKING_DAYS, { ...weekdays, workingWeek: [...weekdays.workingWeek] })).toBe("2027-02-24");
    // A holiday on the Monday pushes it one day.
    expect(addWorkingDays("2027-02-19", 3, { workingWeek: [...weekdays.workingWeek], holidays: ["2027-02-22"], breaks: [] })).toBe("2027-02-25");
    const { dueDate, dueAt } = turnaroundDue(new Date("2027-02-19T10:00:00+01:00"), null);
    expect(dueDate).toBe("2027-02-24");
    // The end of the due day in Lagos.
    expect(dueAt.toISOString()).toBe("2027-02-24T22:59:59.999Z");
  });

  it("closes returns after DCP2 unless DAP allows a late one (for 7 days)", () => {
    const calendar = {
      dueTime: "23:59",
      calendar: { workingWeek: ["MON", "TUE", "WED", "THU", "FRI"], holidays: [], breaks: [] },
      checkpoints: [{ phase: 2, code: "DCP2", name: "Last day to send back", type: "CHECKPOINT", dueAt: "2027-02-19", desks: ["DEAN"], sections: [], requires: [] }],
    } as unknown as CycleCalendar;
    expect(lateReturnBlock({ now: new Date("2027-02-19T20:00:00+01:00"), calendar, lateReturnAllowedAt: null })).toBeNull();
    expect(lateReturnBlock({ now: new Date("2027-02-20T09:00:00+01:00"), calendar, lateReturnAllowedAt: null })).toMatch(/was the last day to send a programme back/);
    expect(lateReturnBlock({ now: new Date("2027-02-22T09:00:00+01:00"), calendar, lateReturnAllowedAt: new Date("2027-02-21T09:00:00+01:00") })).toBeNull();
    expect(lateReturnBlock({ now: new Date("2027-03-05T09:00:00+01:00"), calendar, lateReturnAllowedAt: new Date("2027-02-21T09:00:00+01:00") })).toMatch(/was the last day to send a programme back/);
    // No calendar loaded: no cut-off.
    expect(lateReturnBlock({ now: new Date("2027-03-05T09:00:00+01:00"), calendar: null, lateReturnAllowedAt: null })).toBeNull();
  });

  it("shows a small countdown", () => {
    const due = "2027-02-24T22:59:59.999Z";
    expect(turnaroundLabel(due, new Date("2027-02-22T09:00:00Z")).text).toBe("Due Wednesday, February 24, 2027 · 2 days left");
    expect(turnaroundLabel(due, new Date("2027-02-24T09:00:00Z"))).toMatchObject({ soon: true, overdue: false });
    expect(turnaroundLabel(due, new Date("2027-02-25T09:00:00Z"))).toMatchObject({ overdue: true });
  });
});

describe("D6: the School Board record", () => {
  const now = new Date("2027-02-20T10:00:00+01:00");
  it("needs a meeting date no later than today and a minute reference", () => {
    expect(readSchoolBoardRecord({}, "sub1", now)).toMatchObject({ ok: false });
    expect(readSchoolBoardRecord({ meetingDate: "2027-02-21", reference: "SB/1" }, "sub1", now)).toMatchObject({ ok: false });
    expect(readSchoolBoardRecord({ meetingDate: "2025-01-01", reference: "SB/1" }, "sub1", now)).toMatchObject({ ok: false });
    expect(readSchoolBoardRecord({ meetingDate: "2027-02-18", reference: " " }, "sub1", now)).toMatchObject({ ok: false });
    expect(readSchoolBoardRecord({ meetingDate: "2027-02-18", reference: " SB/2027/04 " }, "sub1", now)).toEqual({
      ok: true,
      record: { meetingDate: "2027-02-18", reference: "SB/2027/04", minutesFileKey: null },
    });
  });

  it("accepts only minutes uploaded for this programme, and keeps them off the general file address", () => {
    const key = minutesKeyFor("sub1");
    expect(isMinutesKeyFor("sub1", key)).toBe(true);
    expect(isMinutesKeyFor("sub2", key)).toBe(false);
    expect(isMinutesKeyFor("sub1", "school-board-minutes/sub1/../../x.pdf")).toBe(false);
    expect(isMinutesKey(key)).toBe(true);
    expect(readSchoolBoardRecord({ meetingDate: "2027-02-18", reference: "SB/1", minutesFileKey: minutesKeyFor("other") }, "sub1", now)).toMatchObject({ ok: false });
    expect(looksLikePdf(new TextEncoder().encode("%PDF-1.7 ..."))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("<html>"))).toBe(false);
  });
});

describe("L1: school-wide checks", () => {
  const course = (code: string, extra: Partial<DraftCourse> = {}): SchoolProgrammeInput["courses"][number] => ({
    code,
    title: `Course ${code}`,
    units: 3,
    generalEducation: false,
    description: { learningOutcomes: [], courseContent: words(30, code.replace(/\W/g, "")) },
    ...extra,
  });
  const programme = (submissionId: string, courses: SchoolProgrammeInput["courses"], loadFindings: { message: string }[] = []): SchoolProgrammeInput => ({
    submissionId,
    programme: `Programme ${submissionId}`,
    courses,
    loadFindings,
  });

  it("finds nothing when shared courses agree", () => {
    expect(schoolChecks([programme("a", [course("COS 101")]), programme("b", [course("COS 101")])])).toEqual([]);
  });

  it("finds a shared course whose title, units or description differs", () => {
    const findings = schoolChecks([
      programme("a", [course("COS 101")]),
      programme("b", [course("cos101", { title: "Intro to Computing", units: 2, description: { learningOutcomes: [], courseContent: words(30, "other") } })]),
    ]);
    expect(findings.map((finding) => finding.key).sort()).toEqual(["SHARED:COS101:description", "SHARED:COS101:title", "SHARED:COS101:units"]);
    expect(findings.find((finding) => finding.key.endsWith("units"))?.message).toContain("3 units");
  });

  it("finds a code used twice in one programme, near-identical descriptions and loads outside the policy", () => {
    const same = words(30, "same");
    const findings = schoolChecks([
      programme("a", [course("COS 101"), course("COS 101")], [{ message: "100 level, first semester carries 12 units." }]),
      programme("b", [course("ECO 101", { description: { learningOutcomes: [], courseContent: same } })]),
      programme("c", [course("ACC 101", { description: { learningOutcomes: [], courseContent: same } })]),
    ]);
    expect(findings.filter((finding) => finding.kind === "DUPLICATE_CODE")).toHaveLength(1);
    expect(findings.filter((finding) => finding.kind === "NEAR_IDENTICAL").map((finding) => finding.message)).toEqual([
      "ACC 101 and ECO 101 have nearly the same description (Programme b and Programme c).",
    ]);
    expect(findings.find((finding) => finding.kind === "SEMESTER_LOAD")?.message).toBe("Programme a: 100 level, first semester carries 12 units.");
  });

  it("lists a pair of codes with nearly the same description once, with every programme it is in", () => {
    const one = words(30, "one");
    const two = words(30, "two");
    const findings = schoolChecks(
      ["a", "b", "c"].map((id) =>
        programme(id, [
          course("EDU 301", { description: { learningOutcomes: [], courseContent: one } }),
          course("EDU 401", { description: { learningOutcomes: [], courseContent: one } }),
          course(`X${id.toUpperCase()} 101`, { description: { learningOutcomes: [], courseContent: two + id } }),
        ]),
      ),
    ).filter((finding) => finding.kind === "NEAR_IDENTICAL");
    expect(findings.map((finding) => finding.message)).toEqual([
      "EDU 301 and EDU 401 have nearly the same description (Programme a, Programme b and Programme c).",
      expect.stringMatching(/^XA 101 and XB 101/),
      expect.stringMatching(/^XA 101 and XC 101/),
      expect.stringMatching(/^XB 101 and XC 101/),
    ]);
  });

  it("leaves the General Education block alone: it is set centrally", () => {
    expect(
      schoolChecks([
        programme("a", [course("BU-GST 101", { generalEducation: true })]),
        programme("b", [course("BU-GST 101", { generalEducation: true, title: "Other" })]),
      ]),
    ).toEqual([]);
  });
});

describe("F5 (V9): does the description fit its title?", () => {
  const base = (titleFit: { fits: boolean; note: string | null } | null): DraftData =>
    ({
      submissionId: "d",
      phase: 1,
      programme: { code: "X", name: "X", duration: null, isNew: false },
      content: null,
      courses: [
        {
          code: "COS 201",
          title: "Data Structures",
          units: 3,
          level: 200,
          semester: 1,
          status: "CORE",
          inRegistry: true,
          generalEducation: false,
          owned: true,
          description: { learningOutcomes: [], courseContent: words(25), titleFit },
        },
      ],
      staff: [],
      openComments: [],
      courseListConfirmed: true,
      graceBlocked: [],
    }) as DraftData;
  const v9 = (data: DraftData) => runRules(data).filter((finding) => finding.rule === "V9");

  it("is a Please check only when the AI found it doesn't fit the text as it is now", () => {
    expect(v9(base(null))).toEqual([]);
    expect(v9(base({ fits: true, note: "Matches." }))).toEqual([]);
    const [finding] = v9(base({ fits: false, note: "It describes accounting." }));
    expect(finding).toMatchObject({ level: "CHECK", section: "descriptions", key: "V9:COS 201" });
    expect(finding.message).toContain("It describes accounting");
  });

  it("fingerprints the title and plain text, so a result stops counting when either changes", () => {
    expect(titleFitHash("Data Structures", "<p>Arrays and lists</p>")).toBe(titleFitHash(" data structures ", "Arrays  and lists"));
    expect(titleFitHash("Data Structures", "Arrays")).not.toBe(titleFitHash("Algorithms", "Arrays"));
    expect(longEnoughToJudge(words(19))).toBe(false);
    expect(longEnoughToJudge(words(20))).toBe(true);
  });
});

describe("K7: failed searches and synonyms", () => {
  it("never keeps anything that looks like an email address or a phone number", () => {
    expect(missQuery("Quantum  Ethics")).toBe("quantum ethics");
    expect(missQuery("ade@babcock.edu.ng")).toBeNull();
    expect(missQuery("08031234567")).toBeNull();
    expect(missQuery("a")).toBeNull();
  });

  it("checks a synonym group and uses DAP's groups with the built-in ones", () => {
    expect(readSynonymGroup(["siwes"])).toMatchObject({ ok: false });
    expect(readSynonymGroup(["IT", " it "])).toMatchObject({ ok: false });
    expect(readSynonymGroup(["SIWES", "attachment"])).toEqual({ ok: true, words: ["siwes", "attachment"] });
    expect(alternativesOf("attachment")).toEqual([["attachment"]]);
    expect(alternativesOf("attachment", [["attachment", "industrial placement"]])).toEqual([["attachment"], ["industrial", "placement"]]);
    expect(tsQueryOf("attachment", [["attachment", "placement"]])).toBe("(attachment:*) | (placement:*)");
  });
});

describe("L2: the weekly summary's settings", () => {
  it("takes babcock.edu.ng addresses only", () => {
    expect(readRecipients(["avp@babcock.edu.ng", " AVP@babcock.edu.ng "])).toEqual({ ok: true, emails: ["avp@babcock.edu.ng"] });
    expect(readRecipients(["someone@gmail.com"])).toMatchObject({ ok: false });
    expect(readRecipients([])).toEqual({ ok: true, emails: [] });
  });

  it("files each summary under its week's Monday", () => {
    expect(weekOf(new Date("2027-01-11T08:00:00+01:00"))).toBe("2027-01-11");
    expect(weekOf(new Date("2027-01-14T08:00:00+01:00"))).toBe("2027-01-11");
    expect(weekOf(new Date("2027-01-17T23:00:00+01:00"))).toBe("2027-01-11");
  });
});
