import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { EDITION_ROLES, EditionError, bulletinForCopy } from "@/lib/edition/edition";
import { buildPressPackage } from "@/lib/edition/package";
import { generateBulletinDocx } from "@/lib/bulletin/export-docx";
import { generateBulletinPdf } from "@/lib/bulletin/export-pdf";
import { schoolVolume } from "@/lib/bulletin/volume";
import { VERSION_LABELS } from "@/lib/edition/labels";
import { couldNot } from "@/lib/messages";

// A whole-bulletin volume takes a while to build.
export const maxDuration = 120;

/**
 * Task N5: a copy of the whole bulletin, or of one school's volume, in Word
 * or PDF, or the package for Babcock Press.
 *
 * GET ?which=draft|current|<version id>&format=pdf|docx|package&school=<code>
 * - draft: the consolidated draft, made now from the Consolidated
 *   programmes (Academic Planning);
 * - current: the approved text with the changes applied so far;
 * - a version: the Senate pack, the approved master or a final.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireApiUser(EDITION_ROLES);
    if (!auth.ok) return auth.response;
    const params = new URL(request.url).searchParams;
    const format = params.get("format") ?? "pdf";
    if (!["pdf", "docx", "package"].includes(format)) return NextResponse.json({ error: "Choose PDF, Word or the Press package." }, { status: 400 });
    if (format === "package" && auth.user.role === "REGISTRY") return NextResponse.json({ error: "Not found" }, { status: 404 });
    const copy = await bulletinForCopy(auth.user, params.get("which") ?? "draft");
    const volume = {
      scope: "WHOLE" as const,
      title: "Babcock University Academic Bulletin",
      years: copy.years,
      edition: copy.kind === "DRAFT" ? VERSION_LABELS.DRAFT : copy.label,
      draft: copy.kind === "DRAFT" || copy.kind === "SENATE_PACK",
    };
    let data = { ...copy.bulletin, volume };
    const school = params.get("school");
    if (school) {
      const one = schoolVolume(copy.bulletin, school, volume);
      if (!one) return NextResponse.json({ error: "That school has no programme in this text." }, { status: 404 });
      data = one as typeof data;
    }
    const name = [
      "Academic_Bulletin",
      copy.years?.replace("–", "-"),
      school ? school.toUpperCase() : null,
      copy.kind === "DRAFT" ? "Consolidated_Draft" : copy.kind === "SENATE_PACK" ? "Senate_Pack" : copy.kind === "APPROVED_MASTER" ? "Approved_Master" : copy.kind === "FINAL" ? "Final" : "Current",
    ]
      .filter(Boolean)
      .join("_");

    let body: Uint8Array;
    let contentType: string;
    let extension: string;
    if (format === "pdf") {
      body = new Uint8Array(await generateBulletinPdf(data));
      contentType = "application/pdf";
      extension = "pdf";
    } else if (format === "docx") {
      body = new Uint8Array(await generateBulletinDocx(data));
      contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      extension = "docx";
    } else {
      const person = await prisma.user.findUnique({ where: { id: auth.user.id }, select: { firstName: true, lastName: true } });
      body = await buildPressPackage({
        bulletin: data,
        label: copy.label,
        hash: "hash" in copy ? (copy.hash ?? null) : null,
        changes: copy.changes,
        generatedBy: person ? `${person.firstName} ${person.lastName}` : "the app",
      });
      contentType = "application/zip";
      extension = "zip";
    }
    return new NextResponse(body as unknown as BodyInit, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${name}${format === "package" ? "_Press_Package" : ""}.${extension}"`,
        "Content-Length": String(body.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof EditionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to make a copy of the bulletin:", error);
    return NextResponse.json({ error: couldNot("make the copy") }, { status: 500 });
  }
}
