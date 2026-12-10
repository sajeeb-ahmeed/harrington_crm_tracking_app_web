import { randomUUID } from "node:crypto";
import { Credential, User } from "@/db/models";
import { hashLocalPassword } from "@/lib/local-auth";
import { normalizeEmail, normalizePhone } from "@/lib/normalize";

function provisioningEnabled(): boolean {
  const configured = process.env.PROVISION_SUPERADMIN?.trim().toLowerCase();
  if (configured === "false") return false;
  if (configured === "true") return true;
  return process.env.NODE_ENV === "production";
}

export async function ensureAutomaticSuperAdmin(): Promise<void> {
  if (!provisioningEnabled()) return;

  const name = process.env.SUPERADMIN_NAME?.trim() || "Harrington Super Admin";
  const email = normalizeEmail(process.env.SUPERADMIN_EMAIL?.trim() || "superadmin@harrington.local");
  const password = process.env.SUPERADMIN_PASSWORD?.trim() || "";
  const employeeId = (process.env.SUPERADMIN_EMPLOYEE_ID?.trim() || "H-SA-001").toUpperCase();
  const phone = normalizePhone(process.env.SUPERADMIN_PHONE?.trim() || "+8801700000000");
  const resetPassword = process.env.RESET_SUPERADMIN_PASSWORD === "true";

  const existing = await User.findOne({ $or: [{ email }, { employeeId }] }).lean();
  const userId = existing?.id || randomUUID();
  const credentialExists = existing ? await Credential.exists({ userId }) : false;
  const needsPassword = !credentialExists || resetPassword;

  if (needsPassword && (password.length < 12 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password))) {
    throw new Error(
      "SUPERADMIN_PASSWORD is required for initial provisioning or password reset and must contain at least 12 characters with uppercase, lowercase, and a number.",
    );
  }

  const now = new Date();
  const userUpdate: Record<string, Record<string, unknown>> = {
    $set: {
      employeeId,
      email,
      role: "SUPER_ADMIN",
      roleKey: "SUPER_ADMIN",
      permissionAllow: [],
      permissionDeny: [],
      status: "ACTIVE",
      updatedAt: now,
    },
    $setOnInsert: {
      id: userId,
      name,
      phone,
      normalizedPhone: phone,
      location: "Dhaka",
      territory: "Bangladesh Operations",
      manager: null,
      managerUserId: null,
      designation: "Super Administrator",
      department: "Executive Management",
      departmentId: null,
      about: "",
      bio: "Primary Harrington CRM Super Administrator.",
      photoKey: null,
      createdAt: now,
      lastActiveAt: null,
      sessionInvalidBefore: null,
      sessionVersion: 0,
    },
  };
  if (existing && resetPassword) {
    userUpdate.$set.sessionInvalidBefore = now;
    userUpdate.$inc = { sessionVersion: 1 };
  }

  await User.updateOne(
    { id: userId },
    userUpdate,
    { upsert: true, timestamps: false },
  );

  if (needsPassword) {
    const credential = await hashLocalPassword(password);
    await Credential.updateOne(
      { userId },
      {
        $set: {
          userId,
          email,
          passwordHash: credential.hash,
          passwordSalt: credential.salt,
          failedLoginCount: 0,
          lockedUntil: null,
          lastFailedLoginAt: null,
          passwordChangedAt: now,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true, timestamps: false },
    );
  } else {
    await Credential.updateOne(
      { userId },
      { $set: { email, updatedAt: now } },
      { timestamps: false },
    );
  }
}
