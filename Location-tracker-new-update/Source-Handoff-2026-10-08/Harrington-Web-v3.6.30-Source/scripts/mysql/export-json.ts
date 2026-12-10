import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { allModels } from "@/db/models";
import { connectDatabase, disconnectDatabase } from "@/db/mysql";

const output = path.resolve(process.argv[2] || `backups/mysql-json-${new Date().toISOString().replace(/[:.]/g, "-")}`);
await mkdir(output, { recursive: true });
await connectDatabase();
for (const model of allModels) {
  const rows = await model.find({}).lean();
  await writeFile(path.join(output, `${model.modelName}.json`), JSON.stringify(rows, null, 2));
  console.log(`${model.modelName}: ${rows.length}`);
}
await disconnectDatabase();
console.log(`Export written to ${output}`);
