import { connectDatabase, disconnectDatabase } from "../db/mysql";
import { verifySystem } from "../app/api/system-verification/route";

async function main() {
  await connectDatabase();
  const result = await verifySystem();
  console.log(JSON.stringify(result, null, 2));
  await disconnectDatabase();
  process.exit(result.overall === "FAIL" ? 2 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
