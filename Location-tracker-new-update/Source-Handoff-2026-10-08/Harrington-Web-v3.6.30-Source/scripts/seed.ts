import { disconnectDatabase } from "@/db/mysql";
import { connectDatabase } from "../db/mysql";
import { seedDatabase } from "../db/seed";
import { assertDemoSeedAllowed, sanitizedDatabaseSummary } from "./qa-safety";

assertDemoSeedAllowed();
console.log(JSON.stringify({ safety: sanitizedDatabaseSummary() }));
await connectDatabase();
await seedDatabase({ resetPasswords: true });
console.log("MySQL rich demo seed completed.");
console.log(`Super Admin: ${process.env.SEED_SUPERADMIN_EMAIL || "superadmin@harrington.local"}`);
console.log(`Admin: ${process.env.SEED_ADMIN_EMAIL || "admin@harrington.local"}`);
console.log(`Primary Sales User: ${process.env.SEED_SALES_EMAIL || "sales@harrington.local"}`);
console.log("Additional demo users: samiha.karim, imran.hossain, farzana.akter, mahmud.hasan, and rashidul.alam at @harrington.local.");
console.log("Passwords come only from explicit SEED_*_PASSWORD or SEED_DEMO_PASSWORD environment values.");
await disconnectDatabase();
