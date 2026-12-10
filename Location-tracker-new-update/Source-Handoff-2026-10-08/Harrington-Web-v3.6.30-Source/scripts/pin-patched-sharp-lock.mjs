import { readFile, writeFile } from "node:fs/promises";

const lockPath = new URL("../package-lock.json", import.meta.url);
const lock = JSON.parse(await readFile(lockPath, "utf8"));
const packages = lock.packages ?? {};
const nextPackage = packages["node_modules/next"];

if (!nextPackage?.optionalDependencies?.sharp) {
  throw new Error("Next.js optional sharp dependency was not found in package-lock.json.");
}

nextPackage.optionalDependencies.sharp = "0.35.3";

for (const packagePath of Object.keys(packages)) {
  if (
    packagePath === "node_modules/next/node_modules/sharp" ||
    packagePath.startsWith("node_modules/next/node_modules/sharp/") ||
    packagePath.startsWith("node_modules/next/node_modules/@img/sharp")
  ) {
    delete packages[packagePath];
  }
}

await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
