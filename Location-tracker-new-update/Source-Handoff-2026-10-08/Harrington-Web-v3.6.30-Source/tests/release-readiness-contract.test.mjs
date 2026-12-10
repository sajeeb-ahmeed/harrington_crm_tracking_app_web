import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (relative) => readFile(new URL(relative, root), "utf8");

test("mutable QA and demo workflows are protected by a dedicated-database guard", async () => {
  const [guard, seed, enterpriseSeed, smoke, pkg] = await Promise.all([
    read("scripts/qa-safety.ts"), read("scripts/seed.ts"), read("scripts/seed-enterprise.ts"), read("scripts/api-smoke.ts"), read("package.json"),
  ]);
  assert.match(guard, /assertQaDatabase/);
  assert.match(guard, /assertDemoSeedAllowed/);
  assert.match(guard, /qa\|test\|testing\|staging/);
  assert.match(seed, /assertDemoSeedAllowed\(\)/);
  assert.match(enterpriseSeed, /assertDemoSeedAllowed\(\)/);
  assert.match(smoke, /assertQaDatabase\("Authenticated API smoke testing"\)/);
  assert.match(smoke, /One Client, One Catalog duplicate protection/);
  assert.match(smoke, /Sales User cannot access employee administration/);
  assert.match(pkg, /"qa:api"/);
  assert.match(pkg, /"qa:green"/);
  assert.match(pkg, /"qa:static"/);
});

test("all high-volume operational APIs expose server-side pagination", async () => {
  for (const file of [
    "app/api/users/route.ts", "app/api/clients/route.ts", "app/api/visits/route.ts",
    "app/api/follow-ups/route.ts", "app/api/catalogs/route.ts", "app/api/tasks/route.ts",
    "app/api/notifications/route.ts", "app/api/attendance/route.ts", "app/api/audit-logs/route.ts",
    "app/api/chat/route.ts", "app/api/locations/route.ts", "app/api/hr/route.ts",
  ]) {
    const source = await read(file);
    assert.match(source, /pagination|page/, `${file} must expose pagination metadata or page handling`);
    assert.match(source, /limit/, `${file} must enforce a bounded page size`);
  }
});

test("MySQL schema migration is repeat-safe and non-destructive", async () => {
  const [schema, runtime, importer] = await Promise.all([
    read("db/sql-schema.ts"), read("db/mysql.ts"), read("scripts/mysql/import-mongodb-export.ts"),
  ]);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS/);
  assert.match(runtime, /ensureMySqlSchema/);
  assert.match(importer, /updateOne/);
  for (const source of [schema, runtime, importer]) assert.doesNotMatch(source, /DROP DATABASE|DROP TABLE|TRUNCATE TABLE/i);
});

test("release documentation and environment template cover safe upgrade and QA", async () => {
  const [example, readme, , qa] = await Promise.all([
    read(".env.example"), read("README.md"), read("UPGRADE-TO-2.0.md"), read("QA-REPORT-v2.0.md"),
  ]);
  for (const key of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD", "SESSION_SECRET", "ALLOWED_ORIGINS", "AUTO_SEED"]) assert.match(example, new RegExp(`^${key}=`, "m"));
  assert.match(example, /ALLOW_QA_MUTATIONS/);
  assert.match(example, /ALLOW_DEMO_SEED/);
  assert.match(readme, /does not reset|do not reset|non-destructive|additive/i);
  assert.match(readme, /MySQL|MariaDB/);
  assert.match(qa, /GREEN-VERIFICATION-REPORT/);
  assert.match(qa, /fully green only when every stage is `PASS`/i);
});

test("no nested API route is missed by the authentication contract", async () => {
  async function walk(url, prefix = "app/api") {
    const files = [];
    for (const entry of await readdir(url, { withFileTypes: true })) {
      if (entry.isDirectory()) files.push(...await walk(new URL(`${entry.name}/`, url), `${prefix}/${entry.name}`));
      else if (entry.name === "route.ts") files.push(`${prefix}/route.ts`);
    }
    return files;
  }
  const publicRoutes = new Set([
    "app/api/health/route.ts", "app/api/local-login/route.ts", "app/api/register/route.ts", "app/api/auth/refresh/route.ts", "app/api/mobile/release/route.ts",
  ]);
  for (const file of await walk(new URL("app/api/", root))) {
    if (publicRoutes.has(file)) continue;
    assert.match(await read(file), /getActor\(request\)/, `${file} must authenticate server-side`);
  }
});


test("green verification orchestrates source, build, database, server, API, and post-API integrity gates", async () => {
  const [green, staticAudit, windows] = await Promise.all([
    read("scripts/green-verify.ts"), read("scripts/static-release-audit.mjs"), read("VERIFY-GREEN.cmd"),
  ]);
  for (const expected of [
    "Static release audit", "TypeScript typecheck", "ESLint", "Automated tests",
    "Next.js production build", "Production dependency audit", "QA development seed",
    "MySQL schema deployment", "MySQL pre-API verification",
    "Authenticated API and CRUD smoke suite", "MySQL post-API verification",
  ]) assert.match(green, new RegExp(expected));
  assert.match(green, /assertQaDatabase\("Full green verification"\)/);
  assert.match(green, /GREEN-VERIFICATION-REPORT\.md/);
  assert.match(staticAudit, /Regex injection protection/);
  assert.match(staticAudit, /Protected API authorization coverage/);
  assert.match(windows, /npm run qa:green/);
});

test("all database-backed free-text searches escape regular-expression syntax", async () => {
  const normalize = await read("lib/normalize.ts");
  const auditRoute = await read("app/api/audit-logs/route.ts");
  assert.match(normalize, /export function escapeRegex/);
  assert.match(auditRoute, /escapeRegex\(search\)/);
  assert.doesNotMatch(auditRoute, /\$regex:\s*search/);
});
