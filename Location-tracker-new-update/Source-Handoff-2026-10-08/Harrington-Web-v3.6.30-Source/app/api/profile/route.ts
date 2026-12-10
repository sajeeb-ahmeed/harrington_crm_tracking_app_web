import { ActivityLog, Client, CatalogRequest, User, Visit } from "@/db/models";
import { getActor } from "@/lib/auth";
import { apiError, requiredText } from "@/lib/api";
import { normalizeLabel, normalizePhone } from "@/lib/normalize";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    const [user, clients, visits, followUps, catalogs] = await Promise.all([
      User.findOne({ id: actor.id }).lean(),
      Client.countDocuments({ ownerUserId: actor.id }),
      Visit.countDocuments({ userId: actor.id }),
      Visit.countDocuments({ userId: actor.id, status: "FOLLOW_UP", followUpStatus: { $ne: "COMPLETED" } }),
      CatalogRequest.countDocuments({ requestedBy: actor.id, status: { $in: ["ISSUED", "REPLACEMENT_ISSUED"] } }),
    ]);
    if (!user) return Response.json({ error: "Profile not found." }, { status: 404 });

    return Response.json({
      profile: {
        id: user.id,
        employeeId: user.employeeId,
        name: user.name,
        email: user.email,
        phone: user.phone,
        location: user.location,
        territory: user.territory,
        manager: user.manager ?? null,
        designation: user.designation ?? "",
        department: user.department ?? "",
        about: user.about ?? "",
        bio: user.bio ?? "",
        role: actor.role,
        storedRole: user.role,
        roleKey: user.roleKey ?? user.role,
        managerUserId: user.managerUserId ?? null,
        departmentId: user.departmentId ?? null,
        permissions: actor.permissions,
        status: user.status,
        photoKey: user.photoKey ?? null,
        lastActiveAt: user.lastActiveAt?.toISOString() ?? null,
        createdAt: user.createdAt.toISOString(),
        stats: { clients, visits, followUps, catalogs },
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    const body = (await request.json()) as Record<string, unknown>;
    const current = await User.findOne({ id: actor.id }).lean();
    if (!current) return Response.json({ error: "Profile not found." }, { status: 404 });

    const name = body.name === undefined
      ? current.name
      : requiredText(body.name, "Full name").slice(0, 120);
    const phone = body.phone === undefined
      ? normalizePhone(current.phone || "")
      : normalizePhone(typeof body.phone === "string" ? body.phone : "");
    const location = body.location === undefined
      ? current.location || ""
      : normalizeLabel(typeof body.location === "string" ? body.location : "").slice(0, 160);
    const territory = body.territory === undefined
      ? current.territory || ""
      : normalizeLabel(typeof body.territory === "string" ? body.territory : "").slice(0, 160);
    const designation = body.designation === undefined ? current.designation || "" : normalizeLabel(typeof body.designation === "string" ? body.designation : "").slice(0, 120);
    const department = body.department === undefined ? current.department || "" : normalizeLabel(typeof body.department === "string" ? body.department : "").slice(0, 120);
    const about = body.about === undefined ? current.about || "" : (typeof body.about === "string" ? body.about.trim().slice(0, 240) : "");
    const bio = body.bio === undefined ? current.bio || "" : (typeof body.bio === "string" ? body.bio.trim().slice(0, 1000) : "");

    const phoneWasEdited = body.phone !== undefined && phone !== normalizePhone(current.phone || "");
    if (phoneWasEdited && phone && phone.length < 11) return Response.json({ error: "Enter a valid Bangladesh phone number or leave it blank." }, { status: 400 });
    if (phoneWasEdited && phone && await activeUserWithPhone(phone, actor.id)) {
      return Response.json({
        error: "This personal mobile number is already assigned to another active employee.",
        field: "phone",
        code: "DUPLICATE_PERSONAL_PHONE",
      }, { status: 409 });
    }

    const updatedDocument = await User.findOneAndUpdate(
      { id: actor.id },
      { $set: { name, phone, normalizedPhone: phone, location, territory, designation, department, about, bio } },
      { new: true, runValidators: true },
    );
    const updated = updatedDocument?.toObject?.() ?? updatedDocument;
    if (!updated) return Response.json({ error: "Profile not found." }, { status: 404 });

    await ActivityLog.create({
      id: crypto.randomUUID(),
      actorUserId: actor.id,
      action: "PROFILE_UPDATED",
      entityType: "user",
      entityId: actor.id,
      detail: `${name} updated their profile details`,
    });

    return Response.json({
      profile: {
        id: updated.id,
        employeeId: updated.employeeId,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        location: updated.location,
        territory: updated.territory,
        manager: updated.manager ?? null,
        designation: updated.designation ?? "",
        department: updated.department ?? "",
        about: updated.about ?? "",
        bio: updated.bio ?? "",
        role: actor.role,
        storedRole: updated.role,
        roleKey: updated.roleKey ?? updated.role,
        managerUserId: updated.managerUserId ?? null,
        departmentId: updated.departmentId ?? null,
        permissions: actor.permissions,
        status: updated.status,
        photoKey: updated.photoKey ?? null,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

async function activeUserWithPhone(normalizedPhone: string, excludeId: string): Promise<boolean> {
  const users = await User.find({ status: { $ne: "INACTIVE" } })
    .select("id phone normalizedPhone")
    .lean<Array<{ id: string; phone: string; normalizedPhone?: string }>>();
  return users.some((user) => user.id !== excludeId
    && normalizePhone(user.normalizedPhone || user.phone || "") === normalizedPhone);
}
