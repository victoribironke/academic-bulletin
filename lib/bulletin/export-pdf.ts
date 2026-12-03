import PDFDocument from "pdfkit";
import { courseSemesterLabel, courseSemesterOrder } from "@/lib/courses/course-rules";
import { leaderName, leaderRoleLabel } from "@/lib/leaders";
import { CREDIT_SUMMARY_HEADERS, OUTCOMES_LEAD, courseHeading, courseRowTitle, creditSummaryRows, semesterTotal, graduationNumbersLines, programmeCreditSummary } from "@/lib/bulletin/course-layout";
import type {
  BulletinCourse,
  BulletinData,
  BulletinProgramme,
  BulletinStaff,
} from "./generation";
import {
  departmentLabel,
  durationLabel,
  parseStructuredText,
  pdfSafeText,
} from "./document-utils";
import { validateBulletinData } from "./validation";
import { DEPARTMENT_STATEMENTS, UNIVERSITY_HEADING, sectionTitle, universityStatementsFor } from "@/lib/bulletin/page-order";
import { UNIVERSITY_ADMISSION, type AdmissionRoute } from "@/lib/bulletin/admission-wording";
import { loadPhoto } from "@/lib/storage";
import { formatDate } from "@/lib/dates/format";
import {
  VOLUME_CREDIT_HEADERS,
  courseIndex,
  volumeCreditRows,
  volumeProgrammes,
  volumeSchools,
} from "@/lib/bulletin/volume";

const MARGIN = 54;
const NAVY = "#123B66";
const GOLD = "#C99A2E";
const PALE_BLUE = "#EEF4FA";
const LIGHT_BORDER = "#CBD5E1";
const TEXT = "#172033";

type PdfDoc = InstanceType<typeof PDFDocument>;

/** DAP, December 2, 2026: the DRAFT mark across every page, and the line saying who made the copy. */
export type Watermark = { text: string; line: string } | null;
export type PdfOptions = { watermark?: Watermark };

function stampWatermark(doc: PdfDoc, watermark: Watermark | undefined) {
  if (!watermark) return;
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index++) {
    doc.switchToPage(index);
    const { width, height } = doc.page;
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.save();
    doc.rotate(-45, { origin: [width / 2, height / 2] });
    doc.font("Helvetica-Bold").fontSize(46).fillColor("#B91C1C").fillOpacity(0.13);
    doc.text(pdfSafeText(watermark.text), 0, height / 2 - 28, { width, align: "center", lineBreak: false });
    doc.restore();
    doc.save();
    doc.font("Helvetica-Bold").fontSize(7).fillColor("#B91C1C").fillOpacity(1);
    doc.text(pdfSafeText(`${watermark.text}. ${watermark.line}`), MARGIN, 14, { width: width - 2 * MARGIN, align: "center", lineBreak: false });
    doc.restore();
    doc.page.margins.bottom = bottomMargin;
  }
}

function contentWidth(doc: PdfDoc): number {
  return doc.page.width - MARGIN * 2;
}

function resetX(doc: PdfDoc) {
  doc.x = MARGIN;
}

function ensureSpace(doc: PdfDoc, needed: number) {
  if (doc.y + needed > doc.page.height - MARGIN - 18) {
    doc.addPage();
    resetX(doc);
  }
}

function bodyText(doc: PdfDoc, value: string, options?: { bold?: boolean; italic?: boolean }) {
  const text = pdfSafeText(value);
  if (!text) return;
  resetX(doc);
  doc
    .fillColor(TEXT)
    .font(options?.bold ? "Helvetica-Bold" : options?.italic ? "Helvetica-Oblique" : "Helvetica")
    .fontSize(10.5)
    .text(text, MARGIN, doc.y, {
      width: contentWidth(doc),
      lineGap: 3,
      paragraphGap: 4,
    });
  doc.moveDown(0.35);
  resetX(doc);
}

function sectionHeading(doc: PdfDoc, value: string, newPage = true) {
  if (newPage && doc.y > MARGIN + 12) doc.addPage();
  ensureSpace(doc, 52);
  resetX(doc);
  doc
    .fillColor(NAVY)
    .font("Helvetica-Bold")
    .fontSize(17)
    .text(pdfSafeText(value), MARGIN, doc.y, { width: contentWidth(doc) });
  doc
    .moveTo(MARGIN, doc.y + 6)
    .lineTo(MARGIN + 56, doc.y + 6)
    .lineWidth(2)
    .strokeColor(GOLD)
    .stroke();
  doc.y += 16;
  resetX(doc);
}

function subHeading(doc: PdfDoc, value: string) {
  ensureSpace(doc, 34);
  resetX(doc);
  doc
    .fillColor(NAVY)
    .font("Helvetica-Bold")
    .fontSize(12.5)
    .text(pdfSafeText(value), MARGIN, doc.y, { width: contentWidth(doc) });
  doc.moveDown(0.3);
  resetX(doc);
}

function drawTable(
  doc: PdfDoc,
  headers: string[],
  rows: string[][],
  widths: number[],
  options?: { fontSize?: number; firstColumnBold?: boolean },
) {
  const fontSize = options?.fontSize ?? 8.5;
  const tableWidth = widths.reduce((sum, width) => sum + width, 0);
  const paddingX = 5;
  const paddingY = 5;

  const rowHeight = (cells: string[], isHeader = false) => {
    doc.font(isHeader ? "Helvetica-Bold" : "Helvetica").fontSize(fontSize);
    return Math.max(
      22,
      ...cells.map((cell, index) =>
        doc.heightOfString(pdfSafeText(cell || "-"), {
          width: widths[index] - paddingX * 2,
          lineGap: 1,
        }) + paddingY * 2,
      ),
    );
  };

  const drawRow = (cells: string[], header: boolean, rowIndex: number) => {
    const height = rowHeight(cells, header);
    let x = MARGIN;
    const y = doc.y;
    doc.rect(MARGIN, y, tableWidth, height).fill(header ? NAVY : rowIndex % 2 ? PALE_BLUE : "#FFFFFF");
    cells.forEach((cell, index) => {
      doc.rect(x, y, widths[index], height).lineWidth(0.6).strokeColor(LIGHT_BORDER).stroke();
      doc
        .fillColor(header ? "#FFFFFF" : TEXT)
        .font(header || (options?.firstColumnBold && index === 0) ? "Helvetica-Bold" : "Helvetica")
        .fontSize(fontSize)
        .text(pdfSafeText(cell || "-"), x + paddingX, y + paddingY, {
          width: widths[index] - paddingX * 2,
          height: height - paddingY * 2,
          lineGap: 1,
        });
      x += widths[index];
    });
    doc.y = y + height;
    resetX(doc);
  };

  const headerHeight = rowHeight(headers, true);
  ensureSpace(doc, headerHeight + 24);
  drawRow(headers, true, 0);
  rows.forEach((row, index) => {
    const height = rowHeight(row);
    if (doc.y + height > doc.page.height - MARGIN - 18) {
      doc.addPage();
      resetX(doc);
      drawRow(headers, true, 0);
    }
    drawRow(row, false, index);
  });
  doc.y += 12;
  resetX(doc);
}

async function fetchPhoto(url?: string): Promise<Buffer | null> {
  const photo = await loadPhoto(url);
  if (!photo || !/(png|jpe?g)/i.test(photo.contentType)) return null;
  return photo.data;
}

async function loadStaffPhotos(data: BulletinData): Promise<Map<string, Buffer>> {
  const entries = await Promise.all(
    data.programmes.flatMap((programme) => [
      ...programme.staff.map(async (staff) => [staff.id, await fetchPhoto(staff.imageUrl)] as const),
      // E4 and Q4: the Dean's and Head's photos, keyed by programme.
      ...(["dean", "hod"] as const).map(
        async (role) => [`${role}:${programme.id}`, await fetchPhoto(programme.leaders?.[role].imageUrl ?? undefined)] as const,
      ),
    ]),
  );
  return new Map(
    entries.filter((entry): entry is readonly [string, Buffer] => Boolean(entry[1])),
  );
}

function drawStaffTable(
  doc: PdfDoc,
  members: BulletinStaff[],
  photos: Map<string, Buffer>,
) {
  const widths = [48, 128, 92, 88, contentWidth(doc) - 356];
  const headers = ["Photo", "Name", "Rank", "Qualification", "Specialization"];

  const drawHeader = () => {
    let x = MARGIN;
    const y = doc.y;
    const height = 24;
    doc.rect(MARGIN, y, contentWidth(doc), height).fill(NAVY);
    headers.forEach((header, index) => {
      doc.rect(x, y, widths[index], height).lineWidth(0.6).strokeColor(LIGHT_BORDER).stroke();
      doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(8.5).text(header, x + 4, y + 7, {
        width: widths[index] - 8,
      });
      x += widths[index];
    });
    doc.y = y + height;
    resetX(doc);
  };

  ensureSpace(doc, 86);
  drawHeader();
  members.forEach((member, index) => {
    const cells = [member.fullName, member.rank, member.qualification, member.specialization || "-"];
    doc.font("Helvetica").fontSize(8.5);
    const height = Math.max(
      58,
      ...cells.map((cell, cellIndex) =>
        doc.heightOfString(pdfSafeText(cell), { width: widths[cellIndex + 1] - 8 }) + 10,
      ),
    );
    if (doc.y + height > doc.page.height - MARGIN - 18) {
      doc.addPage();
      resetX(doc);
      drawHeader();
    }

    const y = doc.y;
    let x = MARGIN;
    doc.rect(MARGIN, y, contentWidth(doc), height).fill(index % 2 ? PALE_BLUE : "#FFFFFF");
    widths.forEach((width) => {
      doc.rect(x, y, width, height).lineWidth(0.6).strokeColor(LIGHT_BORDER).stroke();
      x += width;
    });

    const photo = photos.get(member.id);
    if (photo) {
      try {
        doc.image(photo, MARGIN + 7, y + 5, { fit: [34, height - 10], align: "center", valign: "center" });
      } catch {
        // Unsupported/corrupt photos are omitted without breaking the bulletin.
      }
    }
    x = MARGIN + widths[0];
    cells.forEach((cell, cellIndex) => {
      doc.fillColor(TEXT).font("Helvetica").fontSize(8.5).text(pdfSafeText(cell), x + 4, y + 6, {
        width: widths[cellIndex + 1] - 8,
        height: height - 12,
      });
      x += widths[cellIndex + 1];
    });
    doc.y = y + height;
    resetX(doc);
  });
  doc.y += 12;
}

function drawStructuredText(doc: PdfDoc, value?: string) {
  for (const block of parseStructuredText(value)) {
    if (block.type === "paragraph") {
      bodyText(doc, block.text);
      continue;
    }
    const columns = Math.max(...block.rows.map((row) => row.length));
    const rows = block.rows.map((row) => [
      ...row,
      ...Array.from({ length: columns - row.length }, () => ""),
    ]);
    const width = contentWidth(doc) / columns;
    drawTable(doc, rows[0], rows.slice(1), Array.from({ length: columns }, () => width), {
      fontSize: 8.5,
      firstColumnBold: true,
    });
  }
}

function drawCover(doc: PdfDoc, programme: BulletinProgramme, draft: boolean) {
  const width = doc.page.width;
  doc.rect(0, 0, width, 120).fill(NAVY);
  doc.rect(0, 120, width, 8).fill(GOLD);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(17).text(
    pdfSafeText(programme.school.toUpperCase()),
    MARGIN,
    52,
    { width: contentWidth(doc), align: "center" },
  );
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(14).text(
    pdfSafeText(departmentLabel(programme.department)),
    MARGIN,
    210,
    { width: contentWidth(doc), align: "center" },
  );
  doc.fontSize(25).text(pdfSafeText(programme.name), MARGIN, 270, {
    width: contentWidth(doc),
    align: "center",
  });
  doc.fillColor(GOLD).fontSize(18).text("ACADEMIC BULLETIN", MARGIN, 350, {
    width: contentWidth(doc),
    align: "center",
  });
  if (draft) {
    doc.roundedRect(MARGIN + 88, 430, contentWidth(doc) - 176, 42, 5).fill(PALE_BLUE);
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(11).text(
      "DRAFT / INCOMPLETE PREVIEW",
      MARGIN + 88,
      445,
      { width: contentWidth(doc) - 176, align: "center" },
    );
  }
  doc.fillColor("#526173").font("Helvetica").fontSize(9.5).text(
    `Generated ${formatDate(new Date())}`,
    MARGIN,
    doc.page.height - 92,
    { width: contentWidth(doc), align: "center" },
  );
  doc.addPage();
  resetX(doc);
}

function drawStaffSection(
  doc: PdfDoc,
  programme: BulletinProgramme,
  photos: Map<string, Buffer>,
) {
  sectionHeading(doc, sectionTitle("Staff Directory"));
  drawLeaders(doc, programme, photos);
  const groups = [
    ["Academic Staff", "ACADEMIC"],
    ["Adjunct Academic Staff", "ADJUNCT"],
    ["Non-Academic Staff", "NON_ACADEMIC"],
  ] as const;
  for (const [label, type] of groups) {
    const members = programme.staff.filter((staff) => staff.type === type);
    subHeading(doc, label);
    if (members.length === 0) bodyText(doc, "No staff listed in this category.", { italic: true });
    else drawStaffTable(doc, members, photos);
  }
}

/** Q4: the Dean's and Head's photos, with the title and full name under each. */
function drawLeaders(doc: PdfDoc, programme: BulletinProgramme, photos: Map<string, Buffer>) {
  const cards = (["dean", "hod"] as const)
    .map((role) => ({ role, leader: programme.leaders?.[role], photo: photos.get(`${role}:${programme.id}`) }))
    .filter((card) => card.photo || (card.leader && leaderName(card.leader)));
  if (cards.length === 0) return;
  ensureSpace(doc, 170);
  const top = doc.y;
  const columnWidth = contentWidth(doc) / 2;
  cards.forEach((card, index) => {
    const x = MARGIN + index * columnWidth;
    if (card.photo) {
      try {
        doc.image(card.photo, x + columnWidth / 2 - 45, top, { fit: [90, 110], align: "center", valign: "center" });
      } catch {
        // An unreadable photo is left out without breaking the bulletin.
      }
    }
    const printed = card.leader ? leaderName(card.leader) : null;
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(10.5).text(pdfSafeText(printed ?? ""), x, top + 116, { width: columnWidth, align: "center" });
    doc.fillColor(TEXT).font("Helvetica").fontSize(9.5).text(leaderRoleLabel(card.role, card.leader), x, top + 132, { width: columnWidth, align: "center" });
  });
  doc.y = top + 156;
  resetX(doc);
}

/** W14: the university's vision and mission open every programme page. */
function drawUniversity(doc: PdfDoc, data: BulletinData) {
  const statements = universityStatementsFor(data.university);
  if (!statements) return;
  sectionHeading(doc, UNIVERSITY_HEADING);
  if (statements.vision) {
    subHeading(doc, "Vision");
    bodyText(doc, statements.vision);
  }
  if (statements.mission) {
    subHeading(doc, "Mission");
    bodyText(doc, statements.mission);
  }
}

function drawProgrammeOverview(doc: PdfDoc, programme: BulletinProgramme, newPage = true) {
  sectionHeading(doc, sectionTitle("Programme Vision, Mission, Philosophy and Objectives"), newPage);
  const content = programme.content;
  // W14: the department's vision, mission and philosophy, in that order.
  DEPARTMENT_STATEMENTS.forEach(([label, key]) => {
    const value = content?.[key];
    if (!value) return;
    subHeading(doc, label);
    bodyText(doc, value);
  });
  const lists: Array<[string, string[] | undefined]> = [
    ["Programme Objectives", content?.objectives],
    ["Unique Features", content?.uniqueFeatures],
    ["Employability Skills", content?.employability],
    ["21st Century Skills", content?.centurySkills],
  ];
  lists.forEach(([label, values]) => {
    if (!values?.length) return;
    subHeading(doc, label);
    values.forEach((value, index) => bodyText(doc, `${label === "Programme Objectives" ? `${index + 1}.` : "-"} ${value}`));
  });
}

function drawAdmission(doc: PdfDoc, programme: BulletinProgramme) {
  sectionHeading(doc, sectionTitle("Admission and Graduation Requirements"));
  const content = programme.content;
  // W13: the university-wide wording first, then the programme's own.
  const fields: Array<[string, AdmissionRoute, string | undefined]> = [
    ["UTME Entry Requirements", "utme", content?.utmeRequirements],
    ["Direct Entry Requirements", "directEntry", content?.directEntryRequirements],
    ["Inter-University Transfer Requirements", "transfer", content?.transferRequirements],
  ];
  fields.forEach(([label, route, value]) => {
    subHeading(doc, label);
    bodyText(doc, UNIVERSITY_ADMISSION[route].text);
    if (value) drawStructuredText(doc, value);
  });
  if (content?.minimumDuration) {
    subHeading(doc, "Programme Duration");
    bodyText(doc, `Minimum Duration: ${durationLabel(content.minimumDuration)}`);
  }
  if (content?.graduationRequirements) {
    subHeading(doc, "Graduation Requirements");
    drawStructuredText(doc, content.graduationRequirements);
  }

  // W4: the credit summary and W5: the graduation numbers, built by the app.
  const credits = programmeCreditSummary(programme);
  for (const line of graduationNumbersLines(programme)) bodyText(doc, line);
  subHeading(doc, "Credit Summary");
  const width = contentWidth(doc);
  drawTable(doc, CREDIT_SUMMARY_HEADERS, creditSummaryRows(credits), [110, (width - 110) / 4, (width - 110) / 4, (width - 110) / 4, (width - 110) / 4], { firstColumnBold: true });
  if (content?.minimumCGPA) bodyText(doc, `Minimum CGPA: ${content.minimumCGPA}`, { bold: true });
}

function groupCourses(courses: BulletinCourse[]) {
  // Semester is null for a sessional course with no semester (B13).
  const grouped = new Map<number, Map<number | null, BulletinCourse[]>>();
  courses.forEach((course) => {
    if (!grouped.has(course.level)) grouped.set(course.level, new Map());
    const semesters = grouped.get(course.level)!;
    if (!semesters.has(course.semester)) semesters.set(course.semester, []);
    semesters.get(course.semester)!.push(course);
  });
  return grouped;
}

function drawCourseStructure(doc: PdfDoc, programme: BulletinProgramme) {
  sectionHeading(doc, sectionTitle("Programme Course Structure"));
  const grouped = groupCourses(programme.courses);
  if (grouped.size === 0) {
    bodyText(doc, "No course structure has been provided.", { italic: true });
    return;
  }
  [...grouped.entries()].sort(([a], [b]) => a - b).forEach(([level, semesters]) => {
    subHeading(doc, `${level} Level`);
    [...semesters.entries()].sort(([a], [b]) => courseSemesterOrder(a) - courseSemesterOrder(b)).forEach(([semester, courses]) => {
      bodyText(doc, courseSemesterLabel(semester), { bold: true });
      const rows = courses.map((course) => [
        course.code,
        courseRowTitle(course, programme),
        course.status,
        String(course.units),
        course.prerequisites || "-",
      ]);
      const total = semesterTotal(courses, programme);
      rows.push(["", total.label, "", String(total.units), ""]);
      drawTable(doc, ["Code", "Title", "Status", "Units", "Prerequisites"], rows, [66, 210, 72, 48, contentWidth(doc) - 396], { firstColumnBold: true });
    });
  });
}

function drawCourseDescriptions(doc: PdfDoc, programme: BulletinProgramme) {
  sectionHeading(doc, sectionTitle("Course Descriptions"));
  const courses = programme.courses.filter((course) => course.description);
  if (courses.length === 0) {
    bodyText(doc, "No course descriptions are available.", { italic: true });
    return;
  }
  courses.forEach((course) => {
    ensureSpace(doc, 110);
    // W15: the heading line, the lead-in, the outcomes, then the content.
    subHeading(doc, courseHeading(course));
    const description = course.description!;
    if (description.learningOutcomes?.length) {
      bodyText(doc, OUTCOMES_LEAD, { bold: true });
      description.learningOutcomes.forEach((outcome, index) => bodyText(doc, `${index + 1}. ${outcome}`));
    }
    if (description.courseContent) {
      bodyText(doc, "Course Content", { bold: true });
      drawStructuredText(doc, description.courseContent);
    }
    if (description.labWork) {
      bodyText(doc, "Lab or Practical Work", { bold: true });
      drawStructuredText(doc, description.labWork);
    }
    if (description.entrepreneurialAspect) {
      bodyText(doc, "Entrepreneurial or Practical Aspect", { bold: true });
      drawStructuredText(doc, description.entrepreneurialAspect);
    }
    doc.y += 8;
  });
}

function drawRegulations(doc: PdfDoc, programme: BulletinProgramme) {
  if (!programme.content?.sectionF?.content && !programme.content?.sectionG?.content) return;
  sectionHeading(doc, sectionTitle("Regulations and Summary of Changes"));
  if (programme.content.sectionF?.content) {
    subHeading(doc, "Programme Regulations");
    drawStructuredText(doc, programme.content.sectionF.content);
  }
  if (programme.content.sectionG?.content) {
    subHeading(doc, "Summary of Changes");
    drawStructuredText(doc, programme.content.sectionG.content);
  }
}

function addHeadersAndFooters(doc: PdfDoc) {
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index++) {
    doc.switchToPage(index);
    if (index > 0) {
      doc.fillColor("#5A6775").font("Helvetica").fontSize(8).text(
        "Babcock University Academic Bulletin",
        MARGIN,
        24,
        { width: contentWidth(doc), align: "left", lineBreak: false },
      );
    }
    // PDFKit normally treats the footer area as outside the writable page
    // and silently adds another page when text is placed there. Temporarily
    // remove the bottom margin while drawing the footer so the footer stays
    // on the page being numbered.
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.fillColor("#5A6775").font("Helvetica").fontSize(8).text(
      `Page ${index + 1}`,
      MARGIN,
      doc.page.height - 34,
      { width: contentWidth(doc), align: "center", lineBreak: false },
    );
    doc.page.margins.bottom = bottomMargin;
  }
}

// ---------------------------------------------------------------------------
// N5: the whole bulletin, or a school's volume

const CONTENTS_LINE = 15;
const CONTENTS_FIRST_PAGE_LINES = 40;
const CONTENTS_PAGE_LINES = 46;

type ContentsEntry = { level: 0 | 1 | 2; text: string; page: number };

function contentsPagesFor(lines: number): number {
  return lines <= CONTENTS_FIRST_PAGE_LINES ? 1 : 1 + Math.ceil((lines - CONTENTS_FIRST_PAGE_LINES) / CONTENTS_PAGE_LINES);
}

function drawVolumeCover(doc: PdfDoc, data: BulletinData) {
  const volume = data.volume!;
  const width = doc.page.width;
  doc.rect(0, 0, width, 300).fill(NAVY);
  doc.rect(0, 300, width, 10).fill(GOLD);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(15).text("BABCOCK UNIVERSITY", MARGIN, 110, { width: contentWidth(doc), align: "center", characterSpacing: 2 });
  doc.fontSize(30).text("ACADEMIC BULLETIN", MARGIN, 150, { width: contentWidth(doc), align: "center" });
  if (volume.years) doc.fillColor(GOLD).fontSize(22).text(pdfSafeText(volume.years), MARGIN, 205, { width: contentWidth(doc), align: "center" });
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(20).text(
    pdfSafeText(volume.scope === "SCHOOL" ? volume.school ?? data.title : "All Schools"),
    MARGIN,
    380,
    { width: contentWidth(doc), align: "center" },
  );
  const schools = volumeSchools(data.programmes);
  doc.fillColor("#526173").font("Helvetica").fontSize(11).text(
    `${data.programmes.length} programme${data.programmes.length === 1 ? "" : "s"}${volume.scope === "WHOLE" ? ` in ${schools.length} school${schools.length === 1 ? "" : "s"}` : ""}`,
    MARGIN,
    doc.y + 10,
    { width: contentWidth(doc), align: "center" },
  );
  if (volume.edition) {
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(12).text(pdfSafeText(volume.edition), MARGIN, 470, { width: contentWidth(doc), align: "center" });
  }
  if (volume.draft) {
    doc.roundedRect(MARGIN + 88, 510, contentWidth(doc) - 176, 42, 5).fill(PALE_BLUE);
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(11).text("DRAFT", MARGIN + 88, 525, { width: contentWidth(doc) - 176, align: "center" });
  }
  doc.fillColor("#526173").font("Helvetica").fontSize(9.5).text(`Generated ${formatDate(new Date())}`, MARGIN, doc.page.height - 92, {
    width: contentWidth(doc),
    align: "center",
  });
}

/** A divider page: a school's, or a department's. */
function drawDivider(doc: PdfDoc, kicker: string, title: string, lines: string[]) {
  doc.addPage();
  resetX(doc);
  doc.rect(0, 0, doc.page.width, 14).fill(NAVY);
  doc.rect(0, 14, doc.page.width, 4).fill(GOLD);
  doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(11).text(pdfSafeText(kicker.toUpperCase()), MARGIN, 250, { width: contentWidth(doc), align: "center", characterSpacing: 1.5 });
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(24).text(pdfSafeText(title), MARGIN, 275, { width: contentWidth(doc), align: "center" });
  doc.moveDown(1.2);
  doc.fillColor(TEXT).font("Helvetica").fontSize(11);
  for (const line of lines) doc.text(pdfSafeText(line), MARGIN, doc.y, { width: contentWidth(doc), align: "center", lineGap: 3 });
}

function drawProgrammeTitle(doc: PdfDoc, programme: BulletinProgramme) {
  doc.addPage();
  resetX(doc);
  doc.fillColor("#526173").font("Helvetica").fontSize(9.5).text(pdfSafeText(`${programme.school} · ${departmentLabel(programme.department)}`), MARGIN, MARGIN, {
    width: contentWidth(doc),
  });
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(21).text(pdfSafeText(programme.name), MARGIN, doc.y + 4, { width: contentWidth(doc) });
  doc.moveTo(MARGIN, doc.y + 6).lineTo(MARGIN + 90, doc.y + 6).lineWidth(3).strokeColor(GOLD).stroke();
  doc.y += 22;
  resetX(doc);
}

function drawCourseIndex(doc: PdfDoc, programmes: BulletinProgramme[], startPages: Map<string, number>) {
  sectionHeading(doc, "Course Index");
  bodyText(doc, "Every course in this volume, with the programmes that list it and the page where each programme starts.", { italic: true });
  const rows = courseIndex(programmes).map((entry) => [
    entry.code,
    entry.title,
    String(entry.units),
    entry.programmes.map((item) => `${item.code} p. ${startPages.get(item.id) ?? "-"}`).join(", "),
  ]);
  drawTable(doc, ["Code", "Title", "Units", "Programmes (page)"], rows, [64, 196, 40, contentWidth(doc) - 300], { fontSize: 8.5, firstColumnBold: true });
}

function fillContents(doc: PdfDoc, firstPage: number, pages: number, entries: ContentsEntry[]) {
  let entry = 0;
  for (let page = 0; page < pages; page++) {
    doc.switchToPage(firstPage + page);
    let y = MARGIN;
    if (page === 0) {
      doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(20).text("Contents", MARGIN, y, { width: contentWidth(doc) });
      doc.moveTo(MARGIN, doc.y + 6).lineTo(MARGIN + 56, doc.y + 6).lineWidth(2).strokeColor(GOLD).stroke();
      y = doc.y + 24;
    }
    const lines = page === 0 ? CONTENTS_FIRST_PAGE_LINES : CONTENTS_PAGE_LINES;
    for (let line = 0; line < lines && entry < entries.length; line++, entry++) {
      const item = entries[entry];
      const indent = item.level * 16;
      doc
        .fillColor(item.level === 2 ? TEXT : NAVY)
        .font(item.level === 0 ? "Helvetica-Bold" : "Helvetica")
        .fontSize(item.level === 0 ? 10.5 : 10)
        .text(pdfSafeText(item.text), MARGIN + indent, y, { width: contentWidth(doc) - indent - 44, lineBreak: false, ellipsis: true });
      doc.text(String(item.page), MARGIN, y, { width: contentWidth(doc), align: "right", lineBreak: false });
      y += CONTENTS_LINE;
    }
  }
}

function addVolumeHeadersAndFooters(doc: PdfDoc, title: string, heads: string[]) {
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index++) {
    if (index === 0) continue;
    doc.switchToPage(index);
    const bottomMargin = doc.page.margins.bottom;
    const topMargin = doc.page.margins.top;
    doc.page.margins.bottom = 0;
    doc.page.margins.top = 0;
    const head = heads[index] ?? "";
    if (head) {
      doc.fillColor("#5A6775").font("Helvetica").fontSize(8).text(pdfSafeText(title), MARGIN, 26, { width: contentWidth(doc) / 2, align: "left", lineBreak: false });
      doc.text(pdfSafeText(head), MARGIN + contentWidth(doc) / 2, 26, { width: contentWidth(doc) / 2, align: "right", lineBreak: false, ellipsis: true });
    }
    doc.fillColor("#5A6775").font("Helvetica").fontSize(8).text(String(index + 1), MARGIN, doc.page.height - 34, {
      width: contentWidth(doc),
      align: "center",
      lineBreak: false,
    });
    doc.page.margins.bottom = bottomMargin;
    doc.page.margins.top = topMargin;
  }
}

async function generateVolumePdf(data: BulletinData, options: PdfOptions = {}): Promise<Buffer> {
  const volume = data.volume!;
  const issues = validateBulletinData(data);
  const photos = await loadStaffPhotos(data);
  const schools = volumeSchools(data.programmes);
  const programmes = volumeProgrammes(schools);
  const runningTitle = `Babcock University Academic Bulletin${volume.years ? ` ${volume.years}` : ""}`;
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: `${runningTitle}${volume.scope === "SCHOOL" && volume.school ? `: ${volume.school}` : ""}`, Author: "Babcock University" },
  });
  const chunks: Uint8Array[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Uint8Array) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  // Running heads: each page carries the head that was current when it was added.
  const heads: string[] = [""];
  let head = "";
  doc.on("pageAdded", () => heads.push(head));
  const pageNumber = () => {
    const range = doc.bufferedPageRange();
    return range.start + range.count;
  };

  drawVolumeCover(doc, { ...data, volume: { ...volume, draft: volume.draft || issues.length > 0 || programmes.some((item) => item.submissionStatus !== "APPROVED") } });

  // Contents: reserve the pages now, fill them in once every page number is known.
  const statements = universityStatementsFor(data.university);
  const contentLines =
    (statements ? 1 : 0) +
    schools.reduce((sum, school) => sum + 2 + school.departments.length + school.departments.reduce((count, department) => count + department.programmes.length, 0), 0) +
    1;
  const contentsPages = contentsPagesFor(contentLines);
  head = "Contents";
  for (let page = 0; page < contentsPages; page++) doc.addPage();
  const contentsFirst = 1;
  const entries: ContentsEntry[] = [];
  const startPages = new Map<string, number>();

  if (statements) {
    head = "The University";
    doc.addPage();
    resetX(doc);
    entries.push({ level: 0, text: UNIVERSITY_HEADING, page: pageNumber() });
    sectionHeading(doc, UNIVERSITY_HEADING, false);
    if (statements.vision) {
      subHeading(doc, "Vision");
      bodyText(doc, statements.vision);
    }
    if (statements.mission) {
      subHeading(doc, "Mission");
      bodyText(doc, statements.mission);
    }
  }

  for (const school of schools) {
    head = "";
    drawDivider(
      doc,
      "School",
      school.school,
      school.departments.map((department) => departmentLabel(department.department)),
    );
    entries.push({ level: 0, text: school.school, page: pageNumber() });
    for (const department of school.departments) {
      head = school.school;
      drawDivider(doc, school.school, departmentLabel(department.department), department.programmes.map((programme) => programme.name));
      entries.push({ level: 1, text: departmentLabel(department.department), page: pageNumber() });
      for (const programme of department.programmes) {
        head = `${school.school} · ${programme.name}`;
        drawProgrammeTitle(doc, programme);
        startPages.set(programme.id, pageNumber());
        entries.push({ level: 2, text: programme.name, page: pageNumber() });
        const programmeIssues = issues.filter((item) => item.programmeId === programme.id);
        if (programmeIssues.length > 0) {
          subHeading(doc, "Completeness Notice");
          programmeIssues.forEach((item) => bodyText(doc, `- ${item.message}`));
        }
        // W14: the programme's sections in the same order (the university's
        // vision and mission open the volume once).
        drawProgrammeOverview(doc, programme, programmeIssues.length > 0);
        drawAdmission(doc, programme);
        drawCourseStructure(doc, programme);
        drawCourseDescriptions(doc, programme);
        drawStaffSection(doc, programme, photos);
        drawRegulations(doc, programme);
      }
    }
    head = school.school;
    // W4: the school's credit summaries side by side.
    sectionHeading(doc, `Credit Summary: ${school.school}`);
    entries.push({ level: 1, text: "Credit Summary", page: pageNumber() });
    const width = contentWidth(doc);
    drawTable(doc, VOLUME_CREDIT_HEADERS, volumeCreditRows(school.departments.flatMap((department) => department.programmes)), [width - 320, 80, 80, 80, 80], {
      firstColumnBold: true,
    });
  }

  head = "Course Index";
  doc.addPage();
  resetX(doc);
  entries.push({ level: 0, text: "Course Index", page: pageNumber() });
  drawCourseIndex(doc, programmes, startPages);

  fillContents(doc, contentsFirst, contentsPages, entries);
  addVolumeHeadersAndFooters(doc, runningTitle, heads);
  stampWatermark(doc, options.watermark);
  doc.end();
  return completed;
}

export async function generateBulletinPdf(data: BulletinData, options: PdfOptions = {}): Promise<Buffer> {
  if (data.programmes.length === 0) throw new Error("No programme data available for export");
  if (data.volume) return generateVolumePdf(data, options);

  const first = data.programmes[0];
  const issues = validateBulletinData(data);
  const photos = await loadStaffPhotos(data);
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: `${first.name} - Academic Bulletin`, Author: first.school },
  });
  const chunks: Uint8Array[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Uint8Array) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  data.programmes.forEach((programme, index) => {
    if (index > 0) doc.addPage();
    const programmeIssues = issues.filter((item) => item.programmeId === programme.id);
    const draft = programme.submissionStatus !== "APPROVED" || programmeIssues.length > 0;
    drawCover(doc, programme, draft);
    if (programmeIssues.length > 0) {
      sectionHeading(doc, "Completeness Notice", false);
      bodyText(doc, "This preview is not ready to be treated as a final bulletin.", { bold: true });
      programmeIssues.forEach((item) => bodyText(doc, `- ${item.message}`));
      doc.addPage();
    }
    // W14: the same order on every programme page.
    drawUniversity(doc, data);
    drawProgrammeOverview(doc, programme);
    drawAdmission(doc, programme);
    drawCourseStructure(doc, programme);
    drawCourseDescriptions(doc, programme);
    drawStaffSection(doc, programme, photos);
    drawRegulations(doc, programme);
  });

  addHeadersAndFooters(doc);
  stampWatermark(doc, options.watermark);
  doc.end();
  return completed;
}
