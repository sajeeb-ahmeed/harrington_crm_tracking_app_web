import { disconnectDatabase } from "@/db/mysql";
import { connectDatabase } from "../db/mysql";
import { resetUserPassword } from "../db/seed";

const email = process.env.RESET_USER_EMAIL?.trim();
const password = process.env.RESET_USER_PASSWORD?.trim();
if (!email || !password || password.length < 12) {
  throw new Error("RESET_USER_EMAIL and RESET_USER_PASSWORD are required; the password must contain at least 12 characters.");
}
await connectDatabase();
await resetUserPassword(email, password);
console.log(`Password reset for ${email}.`);
await disconnectDatabase();
