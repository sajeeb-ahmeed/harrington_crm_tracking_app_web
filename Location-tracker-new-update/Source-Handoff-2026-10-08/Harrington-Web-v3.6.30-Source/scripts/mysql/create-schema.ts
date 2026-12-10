import { connectDatabase, databaseHealth, disconnectDatabase } from "@/db/mysql";

await connectDatabase();
const health = await databaseHealth();
console.log(JSON.stringify({ ok: true, action: "schema-ready", ...health }, null, 2));
await disconnectDatabase();
