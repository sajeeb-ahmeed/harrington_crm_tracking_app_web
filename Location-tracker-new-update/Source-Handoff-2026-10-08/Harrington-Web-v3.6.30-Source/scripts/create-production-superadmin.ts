import { randomUUID } from "node:crypto";
import { connectDatabase, disconnectDatabase, withTransaction } from "../db/mysql";
import { Credential, User } from "../db/models";
import { hashLocalPassword } from "../lib/local-auth";
import { normalizeEmail, normalizePhone } from "../lib/normalize";

const name = process.env.NEW_SUPERADMIN_NAME?.trim();
const rawEmail = process.env.NEW_SUPERADMIN_EMAIL?.trim();
const password = process.env.NEW_SUPERADMIN_PASSWORD?.trim();
const employeeId = process.env.NEW_SUPERADMIN_EMPLOYEE_ID?.trim().toUpperCase();
const rawPhone = process.env.NEW_SUPERADMIN_PHONE?.trim();

if (!name) throw new Error("NEW_SUPERADMIN_NAME is required.");
if (!rawEmail) throw new Error("NEW_SUPERADMIN_EMAIL is required.");
if (!password) throw new Error("NEW_SUPERADMIN_PASSWORD is required.");
if (!employeeId) throw new Error("NEW_SUPERADMIN_EMPLOYEE_ID is required.");
if (!rawPhone) throw new Error("NEW_SUPERADMIN_PHONE is required.");

const email = normalizeEmail(rawEmail);
const phone = normalizePhone(rawPhone);

if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter a valid NEW_SUPERADMIN_EMAIL.");
if (password.length < 12 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
  throw new Error("Password must be at least 12 characters and include uppercase, lowercase, and a number.");
}

await connectDatabase();

try {
  const existing = await User.findOne({ $or: [{ email }, { employeeId }] }).lean();
  const userId = existing?.id ?? randomUUID();
  const credential = await hashLocalPassword(password);
  const now = new Date();

  await withTransaction(async (session) => {
    await User.updateOne(
      { id: userId },
      {
        $set: {
          employeeId,
          name,
          email,
          phone,
          normalizedPhone: phone,
          location: "Dhaka",
          territory: "Bangladesh Operations",
          manager: null,
          managerUserId: null,
          designation: "Super Administrator",
          department: "Executive Management",
          departmentId: null,
          bio: "Primary Harrington CRM Super Administrator.",
          role: "SUPER_ADMIN",
          roleKey: "SUPER_ADMIN",
          permissionAllow: [],
          permissionDeny: [],
          status: "ACTIVE",
          photoKey: null,
          lastActiveAt: null,
          sessionInvalidBefore: now,
          updatedAt: now,
        },
        $setOnInsert: {
          id: userId,
          createdAt: now,
          sessionVersion: 0,
        },
        $inc: {
          sessionVersion: existing ? 1 : 0,
        },
      },
      { upsert: true, session },
    );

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
      { upsert: true, session },
    );
  });

  console.log("Super Admin created or updated successfully.");
  console.log({ userId, employeeId, email, role: "SUPER_ADMIN", status: "ACTIVE" });
} finally {
  await disconnectDatabase();
}
