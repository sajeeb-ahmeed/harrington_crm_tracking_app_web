import { withTransaction } from "@/db/mysql";
import { ActivityLog, Credential, Department, Notification, User } from "@/db/models";
import { deleteProfilePhoto, uploadProfilePhoto } from "@/db/gridfs";
import { AccessError } from "@/lib/auth";
import { apiError, requiredText } from "@/lib/api";
import { config } from "@/lib/env";
import { hashLocalPassword, isLocalRequest } from "@/lib/local-auth";
import { normalizeEmail, normalizePhone } from "@/lib/normalize";
import { hasValidFileSignature, PROFILE_IMAGE_TYPES } from "@/lib/file-validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let photoKey: string | null = null;
  try {
    const local = isLocalRequest(request);
    if (!local) throw new AccessError("Password registration is disabled.", 403);

    const form = await request.formData();
    const name = requiredText(form.get("name"), "Full name");
    const employeeId = requiredText(form.get("employeeId"), "Employee ID").toUpperCase();
    const email = normalizeEmail(requiredText(form.get("email"), "Email"));
    const phone = normalizePhone(requiredText(form.get("phone"), "Phone"));
    const location = requiredText(form.get("location"), "Location");
    const territory = requiredText(form.get("territory"), "Territory");
    const manager = typeof form.get("manager") === "string" ? String(form.get("manager")).trim() : "";
    const password = requiredText(form.get("password"), "Password");
    if (!/^\S+@\S+\.\S+$/.test(email)) return Response.json({ error: "Enter a valid work email." }, { status: 400 });
    if (phone.length < 11) return Response.json({ error: "Enter a valid phone number." }, { status: 400 });
    const activeUsers = await User.find({ status: { $ne: "INACTIVE" } }).select("phone normalizedPhone").lean<Array<{ phone: string; normalizedPhone?: string }>>();
    if (activeUsers.some((user) => normalizePhone(user.normalizedPhone || user.phone || "") === phone)) {
      return Response.json({ error: "This personal mobile number is already assigned to another active employee.", field: "phone", code: "DUPLICATE_PERSONAL_PHONE" }, { status: 409 });
    }
    if (password.length < 12 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
      return Response.json({ error: "Password must contain at least 12 characters with uppercase, lowercase, and a number." }, { status: 400 });
    }

    const id = crypto.randomUUID();
    const photo = form.get("photo");
    if (photo instanceof File && photo.size > 0) {
      if (!PROFILE_IMAGE_TYPES.has(photo.type as "image/jpeg" | "image/png" | "image/webp")) return Response.json({ error: "Profile photo must be a JPG, PNG, or WebP image." }, { status: 415 });
      if (photo.size > config.maxProfilePhotoBytes) return Response.json({ error: `Profile photo must be smaller than ${Math.ceil(config.maxProfilePhotoBytes / 1024 / 1024)} MB.` }, { status: 413 });
      if (!(await hasValidFileSignature(photo))) return Response.json({ error: "Profile photo content does not match its declared image type." }, { status: 415 });
      photoKey = await uploadProfilePhoto(photo, { userId: id, uploadedBy: "self-registration" });
    }

    const credential = await hashLocalPassword(password);
    const salesDepartment = await Department.findOne({ key: "SALES_MARKETING", status: "ACTIVE" }).lean();
    const approvers = await User.find({ status: "ACTIVE", $or: [{ role: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } }, { roleKey: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } }] }).select("id").lean();
    await withTransaction(async (session) => {
      await User.create([{
        id, employeeId, name, email, phone, normalizedPhone: phone, location, territory, manager: manager || null,
        role: "SALES_USER", roleKey: "SALES_USER", managerUserId: null, departmentId: salesDepartment?.id ?? null,
        permissionAllow: [], permissionDeny: [], status: "PENDING", photoKey, lastActiveAt: null,
      }], { session });
      await Credential.create([{
        userId: id, email, passwordHash: credential.hash, passwordSalt: credential.salt,
      }], { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: id, action: "SALES_REGISTRATION_SUBMITTED",
        entityType: "USER", entityId: id, detail: `${name} submitted a Sales User registration`,
      }], { session });
      if (approvers.length) {
        await Notification.insertMany(approvers.map((approver) => ({
          id: crypto.randomUUID(), userId: approver.id, type: "ACCOUNT_APPROVAL", title: "New employee registration",
          message: `${name} (${employeeId}) is awaiting account approval.`, entityType: "USER", entityId: id,
          priority: "HIGH", readAt: null, actionUrl: "/?view=users", createdAt: new Date(), updatedAt: new Date(),
        })), { session });
      }
    });

    return Response.json({
      user: { id, employeeId, name, email, phone, location, territory, role: "SALES_USER", status: "PENDING", photoKey },
      message: "Sales User profile submitted. An Admin must approve it before sign-in.",
    }, { status: 201 });
  } catch (error) {
    if (photoKey) await deleteProfilePhoto(photoKey).catch(() => undefined);
    if (isDuplicateKey(error)) {
      return Response.json({ error: "Employee ID, email, or personal mobile number already has a registration." }, { status: 409 });
    }
    return apiError(error);
  }
}

function isDuplicateKey(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const databaseError = error as { code?: number | string; errno?: number };
  return databaseError.code === 11000 || databaseError.code === "ER_DUP_ENTRY" || databaseError.errno === 1062;
}
