import { NextResponse } from "next/server";
import {
  generateDepartmentBulletin,
  generateSchoolBulletin,
  generateInstitutionBulletin,
} from "@/lib/bulletin/generation";
import { generateBulletinDocx } from "@/lib/bulletin/export-docx";
import { generateBulletinPdf } from "@/lib/bulletin/export-pdf";
import { blockingBulletinIssues } from "@/lib/bulletin/validation";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { NO_ACCESS } from "@/lib/messages";

// Large (school or institution-wide) exports can take a while to build.
export const maxDuration = 60;
import { canExportBulletin } from "@/lib/bulletin/access";
import { recordActivity } from "@/lib/activity-log";
import { DRAFT_WATERMARK, type ExportScope, officialCopyAllowed, scopeName, watermarkLine } from "@/lib/bulletin/official-copies";

// GET /api/bulletin/export?level=...&format=docx|pdf&submissionId=...&programmeId=...&departmentId=...&schoolId=...
export async function GET(request: Request) {
  try {
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(request.url);
    const format = searchParams.get("format") || "docx";
    const level = searchParams.get("level") || "programme";
    const submissionId = searchParams.get("submissionId");
    const programmeId = searchParams.get("programmeId");
    const departmentId = searchParams.get("departmentId");
    const schoolId = searchParams.get("schoolId");
    const college = searchParams.get("college");
    // DAP, December 2, 2026: a copy without the DRAFT mark only when asked for and allowed.
    const official = searchParams.get("official") === "1";

    if (!["docx", "pdf"].includes(format)) {
      return NextResponse.json(
        { error: "format must be 'docx' or 'pdf'" },
        { status: 400 },
      );
    }

    if (
      !(await canExportBulletin(auth.user, {
        level,
        submissionId,
        programmeId,
        departmentId,
        schoolId,
        college,
      }))
    ) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }

    let bulletinData;
    let filename: string;
    let finalExport = !submissionId;
    let scope: ExportScope = { level: "institution", id: null };

    // If a specific submissionId is provided, do a programme-level export from that submission
    if (submissionId) {
      const submission = await prisma.submission.findUnique({
        where: { id: submissionId },
        select: { programmeId: true, title: true, status: true },
      });

      if (!submission) {
        return NextResponse.json(
          { error: "Submission not found" },
          { status: 404 },
        );
      }

      bulletinData = await generateDepartmentBulletin(
        submission.programmeId,
        submissionId,
      );
      scope = { level: "programme", id: submission.programmeId };
      filename = submission.title
        .replace(/[^a-zA-Z0-9\s]/g, "")
        .replace(/\s+/g, "_");
      finalExport = submission.status === "APPROVED";
    } else if (level === "programme" || level === "department") {
      // programme and department level require a programmeId or departmentId
      if (programmeId) {
        bulletinData = await generateDepartmentBulletin(programmeId);
        filename = `Programme_Bulletin`;
        scope = { level: "programme", id: programmeId };
      } else if (departmentId) {
        // Find all programmes in the department and generate school-level style
        const dept = await prisma.department.findUnique({
          where: { id: departmentId },
          select: { schoolId: true, name: true },
        });
        if (!dept) {
          return NextResponse.json(
            { error: "Department not found" },
            { status: 404 },
          );
        }
        // For department-level, we use school bulletin but filtered to one department
        const schoolData = await generateSchoolBulletin(dept.schoolId);
        schoolData.programmes = schoolData.programmes.filter(
          (p) => p.department === dept.name,
        );
        schoolData.title = `${dept.name} - Academic Bulletin`;
        bulletinData = schoolData;
        filename = `${dept.name.replace(/\s+/g, "_")}_Bulletin`;
        scope = { level: "department", id: departmentId };
      } else {
        return NextResponse.json(
          {
            error:
              "programmeId or departmentId is required for programme/department export",
          },
          { status: 400 },
        );
      }
    } else if (level === "school") {
      if (!schoolId) {
        return NextResponse.json(
          { error: "schoolId is required for school-level export" },
          { status: 400 },
        );
      }
      bulletinData = await generateSchoolBulletin(schoolId);
      filename = `School_Bulletin`;
      scope = { level: "school", id: schoolId };
    } else if (level === "college") {
      // DAP, December 2, 2026: the schools that share the college's name, together.
      const schools = college
        ? await prisma.school.findMany({ where: { collegeName: college }, select: { id: true }, orderBy: { name: "asc" } })
        : [];
      if (!college || schools.length === 0) {
        return NextResponse.json({ error: "Choose a college with at least one school in it." }, { status: 400 });
      }
      const parts = [];
      for (const school of schools) parts.push(await generateSchoolBulletin(school.id));
      const programmes = parts.flatMap((part) => part.programmes);
      const summary = { ...parts[0].summary };
      for (const key of Object.keys(summary) as (keyof typeof summary)[]) {
        if (typeof summary[key] === "number") {
          (summary as Record<string, unknown>)[key] = parts.reduce((total, part) => total + Number(part.summary[key] ?? 0), 0);
        }
      }
      bulletinData = { ...parts[0], title: `${college} - Academic Bulletin`, programmes, summary };
      filename = `${college.replace(/[^a-zA-Z0-9\s]/g, "").replace(/\s+/g, "_")}_Bulletin`;
      scope = { level: "college", id: college };
    } else if (level === "institution") {
      bulletinData = await generateInstitutionBulletin();
      filename = "Institution_Bulletin";
    } else {
      return NextResponse.json(
        {
          error:
            "Invalid level. Must be 'programme', 'department', 'school', 'college' or 'institution'",
        },
        { status: 400 },
      );
    }

    // DAP, December 2, 2026: an official copy (no DRAFT mark) is the Super
    // Administrator's, or anyone's they authorise once the cycle is complete.
    if (official && !(await officialCopyAllowed(auth.user, scope))) {
      return NextResponse.json(
        {
          error:
            "Copies without the DRAFT mark are the Super Administrator's to give. Once the cycle is complete, ask for one on the Bulletins page.",
          code: "OFFICIAL_COPY_NOT_AUTHORISED",
        },
        { status: 403 },
      );
    }
    const watermark = official
      ? null
      : {
          text: DRAFT_WATERMARK,
          line: watermarkLine(
            (await prisma.user.findUnique({ where: { id: auth.user.id }, select: { firstName: true, lastName: true, role: true } })) ?? {
              firstName: "",
              lastName: "",
              role: auth.user.role,
            },
            new Date(),
          ),
        };

    const validationIssues = blockingBulletinIssues(bulletinData);
    // A draft copy may be incomplete: it says so on every page.
    if (official && finalExport && validationIssues.length > 0) {
      return NextResponse.json(
        {
          error:
            "This bulletin is incomplete and cannot be exported as a final document.",
          issues: validationIssues,
        },
        { status: 422 },
      );
    }

    // Generate document buffer
    let buffer: Buffer;
    let contentType: string;
    let extension: string;

    if (format === "pdf") {
      buffer = await generateBulletinPdf(bulletinData, { watermark });
      contentType = "application/pdf";
      extension = "pdf";
    } else {
      buffer = await generateBulletinDocx(bulletinData, { watermark });
      contentType =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      extension = "docx";
    }

    if (official) {
      await recordActivity({
        actorId: auth.user.id,
        action: "OFFICIAL_COPY_GENERATED",
        entityType: "SYSTEM",
        entityId: null,
        description: `Generated an official copy (no DRAFT mark) of ${await scopeName(scope)} as ${extension.toUpperCase()}.`,
      });
    }

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}${official ? "" : "_DRAFT"}.${extension}"`,
        "Content-Length": String(buffer.length),
      },
    });
  } catch (error) {
    console.error("Failed to export bulletin:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to export bulletin",
      },
      { status: 500 },
    );
  }
}
