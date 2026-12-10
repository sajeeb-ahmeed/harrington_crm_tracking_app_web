// QA ONLY: creates N field-sales test accounts (qa.field.NN@harrington.local)
// with one shared password, for the 50-user attendance load test.
// Never run against production. Usage:
//   QA_FIELD_PASSWORD=... node --env-file=.env.local --import tsx scripts/qa-seed-field-users.ts 50
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { Credential, User } from "@/db/models";
import { hashLocalPassword } from "@/lib/local-auth";

const count = Math.max(1, Math.min(200, Number(process.argv[2] || 50)));
const password = process.env.QA_FIELD_PASSWORD || "";
if (password.length < 12) throw new Error("Set QA_FIELD_PASSWORD (12+ chars).");
if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed QA users in production.");

await connectDatabase();
const credential = await hashLocalPassword(password);
for (let index = 1; index <= count; index += 1) {
  const nn = String(index).padStart(2, "0");
  const id = `usr-qa-field-${nn}`;
  const email = `qa.field.${nn}@harrington.local`;
  await User.updateOne(
    { id },
    { $setOnInsert: {
      id, employeeId: `QA-${nn}`, name: `QA Field ${nn}`, email,
      phone: `+88017990010${nn}`, normalizedPhone: `+88017990010${nn}`,
      location: "Gulshan", territory: "QA", manager: null,
      designation: "Field Executive (QA)", department: "Field Sales", bio: "",
      role: "SALES_USER", status: "ACTIVE", createdAt: new Date(), lastActiveAt: new Date(),
    } },
    { upsert: true },
  );
  await Credential.updateOne(
    { userId: id },
    { $set: { email, passwordHash: credential.hash, passwordSalt: credential.salt, failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null, passwordChangedAt: new Date() } },
    { upsert: true },
  );
}
console.log(`Seeded ${count} QA field users.`);
await disconnectDatabase();
