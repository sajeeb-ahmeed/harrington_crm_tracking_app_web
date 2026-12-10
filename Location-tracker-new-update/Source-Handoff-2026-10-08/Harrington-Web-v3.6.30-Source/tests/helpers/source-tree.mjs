import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile } from "node:fs/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (["node_modules", ".next", ".git", "coverage", "dist"].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else files.push(full);
  }
  return files;
}

export async function readProjectFile(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

export async function readSourceTree(relativeDirectory, extensions = [".ts", ".tsx"]) {
  const directory = path.join(root, relativeDirectory);
  const files = (await walk(directory)).filter((file) => extensions.includes(path.extname(file))).sort();
  return (await Promise.all(files.map((file) => readFile(file, "utf8")))).join("\n");
}

export function projectPath(relativePath) {
  return path.join(root, relativePath);
}
