import assert from "node:assert/strict";
import path from "node:path";
import { readdir, readFile, stat } from "node:fs/promises";
import test from "node:test";
import { projectPath, readProjectFile, readSourceTree } from "./helpers/source-tree.mjs";

async function walk(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (/\.(?:ts|tsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

test("frontend uses feature folders and small compatibility entrypoints", async () => {
  const requiredDirectories = [
    "app/crm/components/shell",
    "app/crm/features/access",
    "app/crm/features/catalogs",
    "app/crm/features/clients",
    "app/crm/features/followups",
    "app/crm/features/overview",
    "app/crm/features/profile",
    "app/crm/features/reports",
    "app/crm/features/users",
    "app/crm/features/visits",
    "app/crm/enterprise",
    "app/crm/hooks",
    "app/crm/utils",
    "app/styles",
  ];
  for (const directory of requiredDirectories) assert.equal((await stat(projectPath(directory))).isDirectory(), true, `${directory} must exist`);

  const appCompatibility = await readProjectFile("app/HarringtonApp.tsx");
  const enterpriseCompatibility = await readProjectFile("app/EnterpriseModules.tsx");
  assert.ok(appCompatibility.split("\n").length <= 8, "HarringtonApp compatibility entry must remain thin");
  assert.ok(enterpriseCompatibility.split("\n").length <= 20, "Enterprise compatibility entry must remain thin");
  assert.match(appCompatibility, /app\/crm|\.\/crm\/HarringtonApp/);
});

test("feature files stay within maintainable size boundaries", async () => {
  const files = await walk(projectPath("app/crm"));
  const violations = [];
  for (const file of files) {
    const lines = (await readFile(file, "utf8")).split("\n").length;
    const relative = path.relative(projectPath("."), file).replaceAll(path.sep, "/");
    const limit = relative.endsWith("app/crm/HarringtonApp.tsx") ? 900 : 500;
    if (lines > limit) violations.push(`${relative}: ${lines} lines (limit ${limit})`);
  }
  assert.deepEqual(violations, []);
});

test("visit presentation helpers belong to the visits domain", async () => {
  const source = await readSourceTree("app/crm/features");
  const visitCalendar = await readProjectFile("app/crm/features/visits/VisitCalendar.tsx");
  assert.match(visitCalendar, /export function progressForVisit/);
  assert.match(visitCalendar, /export function YearCalendarGrid/);
  assert.doesNotMatch(source, /from "\.\.\/reports\/ReportsView"/);
});

test("global styles are layered without changing their load order", async () => {
  const globals = await readProjectFile("app/globals.css");
  for (const stylesheet of ["base", "dashboard", "visual-system", "client-catalog", "enterprise"]) {
    assert.match(globals, new RegExp(`@import "\\./styles/${stylesheet}\\.css"`));
  }
});
