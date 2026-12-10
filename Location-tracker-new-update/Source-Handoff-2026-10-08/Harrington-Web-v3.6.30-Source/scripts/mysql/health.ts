import { connectDatabase, databaseConnectionTarget, databaseHealth, disconnectDatabase } from "@/db/mysql";
import { User, Client, Visit, CatalogAllocation } from "@/db/models";

console.log(JSON.stringify({ checking: databaseConnectionTarget() }, null, 2));
await connectDatabase();
const [health, users, clients, visits, allocations] = await Promise.all([
  databaseHealth(), User.countDocuments(), Client.countDocuments(), Visit.countDocuments(), CatalogAllocation.countDocuments(),
]);
console.log(JSON.stringify({ ok: true, engine: "mysql", ...health, counts: { users, clients, visits, catalogAllocations: allocations } }, null, 2));
await disconnectDatabase();
