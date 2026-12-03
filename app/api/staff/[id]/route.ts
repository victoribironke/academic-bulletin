import { NextResponse } from "next/server";
import { findStaffDuplicate, staffDuplicateMessage } from "@/lib/staff/duplicates";
import { staffDuplicateKeys } from "@/lib/validation/staff-entry";
import prisma from "@/lib/prisma";
import {
  isValidName,
  staffConfirmationName,
  toTitleCase,
} from "@/lib/validation/name-format";
import { canAccessDepartment, requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { archiveRecord, requireDeleteConfirmation, readDeleteBody, requireDeleteReason } from "@/lib/archive";
import { cleanDeleteReason, deleteNeedsReason } from "@/lib/delete-reason";
import { NO_ACCESS, couldNot } from "@/lib/messages";

const VALID_TITLES = ["MR", "MRS", "MS", "DR", "PROF", "ENGR", "BARR", "REV", "PASTOR"];
const VALID_GENDERS = ["MALE", "FEMALE"];
const VALID_QUALIFICATIONS = ["PHD", "MASTERS", "BACHELOR", "HND", "OND"];
const VALID_RANKS = [
  "PROFESSOR",
  "ASSOCIATE_PROFESSOR",
  "SENIOR_LECTURER",
  "LECTURER_I",
  "LECTURER_II",
  "ASSISTANT_LECTURER",
  "GRADUATE_ASSISTANT",
  "OTHER",
];
const VALID_TYPES = ["ACADEMIC", "ADJUNCT", "NON_ACADEMIC"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// GET /api/staff/[id] - Get single staff member
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;

    const staff = await prisma.staff.findUnique({
      where: { id },
      include: {
        department: {
          select: {
            id: true,
            name: true,
            code: true,
            school: {
              select: {
                id: true,
                name: true,
                code: true,
              },
            },
          },
        },
      },
    });

    if (!staff) {
      return NextResponse.json({ error: "Staff not found" }, { status: 404 });
    }

    if (!(await canAccessDepartment(auth.user, staff.department.id))) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }

    return NextResponse.json(staff);
  } catch (error) {
    console.error("Failed to fetch staff:", error);
    return NextResponse.json(
      { error: couldNot("load staff") },
      { status: 500 },
    );
  }
}

// PATCH /api/staff/[id] - Update staff member
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const auth = await requireApiUser([
      "PROGRAMME_COORDINATOR",
      "HOD",
      "ADMIN",
      "SUPER_ADMIN",
    ]);
    if (!auth.ok) return auth.response;

    const body = await request.json();
    const {
      title,
      gender,
      surname,
      middleName,
      firstName,
      highestQualification,
      academicRank,
      customJobTitle,
      specialization,
      email,
      type,
      isActive,
    } = body;

    // Check if staff exists
    const existing = await prisma.staff.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Staff not found" }, { status: 404 });
    }
    if (!(await canAccessDepartment(auth.user, existing.departmentId))) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }

    if (title !== undefined && !VALID_TITLES.includes(title)) {
      return NextResponse.json({ error: "Invalid staff title" }, { status: 400 });
    }
    if (gender !== undefined && !VALID_GENDERS.includes(gender)) {
      return NextResponse.json({ error: "Invalid gender" }, { status: 400 });
    }
    if (
      highestQualification !== undefined &&
      !VALID_QUALIFICATIONS.includes(highestQualification)
    ) {
      return NextResponse.json(
        { error: "Invalid highest qualification" },
        { status: 400 },
      );
    }
    if (academicRank !== undefined && !VALID_RANKS.includes(academicRank)) {
      return NextResponse.json({ error: "Invalid academic rank" }, { status: 400 });
    }
    if (type !== undefined && !VALID_TYPES.includes(type)) {
      return NextResponse.json({ error: "Invalid staff type" }, { status: 400 });
    }
    // The Staff Directory sends each row back whole on every save, so a row
    // saved without an email comes back with email: null (DAP simulation,
    // December 3, 2026: "Couldn't update staff" on every later save).
    if (email !== undefined && email !== null && typeof email !== "string") {
      return NextResponse.json({ error: "Enter a valid staff email address." }, { status: 400 });
    }
    const emailText = typeof email === "string" ? email.trim() : "";
    if (emailText && !EMAIL_PATTERN.test(emailText)) {
      return NextResponse.json(
        { error: "Enter a valid staff email address." },
        { status: 400 },
      );
    }
    const effectiveRank = academicRank ?? existing.academicRank;
    const effectiveJobTitle =
      customJobTitle !== undefined ? customJobTitle : existing.customJobTitle;
    if (effectiveRank === "OTHER" && !effectiveJobTitle?.trim()) {
      return NextResponse.json(
        { error: "A job title is required for non-academic staff." },
        { status: 400 },
      );
    }

    // Validate names if provided
    if (surname !== undefined && !isValidName(surname)) {
      return NextResponse.json(
        {
          error:
            "Invalid surname. Only letters, spaces, hyphens, and apostrophes allowed",
        },
        { status: 400 },
      );
    }
    if (firstName !== undefined && !isValidName(firstName)) {
      return NextResponse.json(
        {
          error:
            "Invalid first name. Only letters, spaces, hyphens, and apostrophes allowed",
        },
        { status: 400 },
      );
    }
    if (middleName && !isValidName(middleName)) {
      return NextResponse.json(
        {
          error:
            "Invalid middle name. Only letters, spaces, hyphens, and apostrophes allowed",
        },
        { status: 400 },
      );
    }

    // DAP, December 3, 2026: an edit can't make this entry repeat another person's.
    if (surname !== undefined || firstName !== undefined || middleName !== undefined || email !== undefined) {
      const person = {
        surname: surname ?? existing.surname,
        firstName: firstName ?? existing.firstName,
        middleName: middleName !== undefined ? middleName : existing.middleName,
        email: email !== undefined ? emailText : existing.email,
      };
      // Only a change of name or email is checked: a row that already repeats
      // another (from before this rule) still saves, so autosave never sticks.
      const identityChanged = staffDuplicateKeys(person).join() !== staffDuplicateKeys(existing).join();
      const duplicate = identityChanged ? await findStaffDuplicate(existing.departmentId, person, id) : null;
      if (duplicate) {
        return NextResponse.json({ error: staffDuplicateMessage(duplicate, person), code: "DUPLICATE_STAFF" }, { status: 409 });
      }
    }

    // Build update data with name formatting
    const updateData: Record<string, unknown> = {};
    if (title !== undefined) updateData.title = title;
    if (gender !== undefined) updateData.gender = gender;
    if (surname !== undefined) updateData.surname = toTitleCase(surname);
    if (middleName !== undefined)
      updateData.middleName = middleName ? toTitleCase(middleName) : null;
    if (firstName !== undefined) updateData.firstName = toTitleCase(firstName);
    if (highestQualification !== undefined)
      updateData.highestQualification = highestQualification;
    if (academicRank !== undefined) updateData.academicRank = academicRank;
    if (specialization !== undefined)
      updateData.specialization = specialization || null;
    if (customJobTitle !== undefined || academicRank !== undefined) {
      updateData.customJobTitle =
        effectiveRank === "OTHER" && effectiveJobTitle
          ? toTitleCase(effectiveJobTitle)
          : null;
    }
    if (email !== undefined) updateData.email = emailText || null;
    if (type !== undefined) {
      updateData.type = type;
    }
    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") {
        return NextResponse.json(
          { error: "isActive must be true or false" },
          { status: 400 },
        );
      }
      updateData.isActive = isActive;
    }

    const staff = await prisma.staff.update({
      where: { id },
      data: updateData,
      include: {
        department: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
      },
    });

    await recordActivity({
      actorId: auth.user.id,
      action: "STAFF_UPDATED",
      entityType: "STAFF",
      entityId: id,
      description: `Updated ${staff.firstName} ${staff.surname}'s staff record.`,
      metadata: {
        departmentId: staff.department.id,
        fields: Object.keys(updateData),
      },
    });

    return NextResponse.json(staff);
  } catch (error) {
    console.error("Failed to update staff:", error);
    return NextResponse.json(
      { error: couldNot("update staff") },
      { status: 500 },
    );
  }
}

// DELETE /api/staff/[id] - Delete staff member
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const auth = await requireApiUser([
      "PROGRAMME_COORDINATOR",
      "HOD",
      "ADMIN",
      "SUPER_ADMIN",
    ]);
    if (!auth.ok) return auth.response;

    const existing = await prisma.staff.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Staff not found" }, { status: 404 });
    }
    if (!(await canAccessDepartment(auth.user, existing.departmentId))) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }

    const name = staffConfirmationName(existing);
    const body = await readDeleteBody(request.clone());
    const unconfirmed = await requireDeleteConfirmation(request, "staff member");
    if (unconfirmed) return unconfirmed;
    // Appendix D: deleting another unit's record also needs a reason.
    const unexplained = requireDeleteReason(
      deleteNeedsReason(auth.user, existing.departmentId),
      body.reason,
    );
    if (unexplained) return unexplained;
    const reason = cleanDeleteReason(body.reason);

    await prisma.$transaction(async (tx) => {
      await recordActivity(
        {
          actorId: auth.user.id,
          action: "STAFF_DELETED",
          entityType: "STAFF",
          entityId: id,
          description: `Deleted ${name}'s staff record. It can be restored from the Archive.${reason ? ` Reason: ${reason}` : ""}`,
          metadata: { departmentId: existing.departmentId, ...(reason && { reason }) },
        },
        tx,
      );
      await archiveRecord(tx, {
        entityType: "STAFF",
        entityId: id,
        label: name,
        data: existing,
        actorId: auth.user.id,
      });
      await tx.staff.delete({ where: { id } });
    });

    return NextResponse.json({ success: true, archived: true });
  } catch (error) {
    console.error("Failed to delete staff:", error);
    return NextResponse.json(
      { error: couldNot("delete staff") },
      { status: 500 },
    );
  }
}
