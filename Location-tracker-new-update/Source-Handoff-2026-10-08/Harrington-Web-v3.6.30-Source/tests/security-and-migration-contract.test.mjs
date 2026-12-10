import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { readSourceTree } from "./helpers/source-tree.mjs";

const projectRoot = new URL("../", import.meta.url);
const read = (relative) => readFile(new URL(relative, projectRoot), "utf8");

async function routeFiles() {
  const apiRoot = new URL("app/api/", projectRoot);
  const files = [];
  async function walk(directory, relative = "app/api") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const childRelative = `${relative}/${entry.name}`;
      const child = new URL(`${entry.name}/`, directory);
      const children = await readdir(child, { withFileTypes: true });
      if (children.some((item) => item.isFile() && item.name === "route.ts")) {
        files.push(`${childRelative}/route.ts`);
      }
      await walk(child, childRelative);
    }
  }
  await walk(apiRoot);
  return files;
}

test("protected API routes retain server-side authentication and permission checks", async () => {
  const publicRoutes = new Set([
    "app/api/health/route.ts",
    "app/api/local-login/route.ts",
    "app/api/register/route.ts",
    "app/api/auth/refresh/route.ts",
    "app/api/mobile/release/route.ts",
  ]);
  for (const file of await routeFiles()) {
    const source = await read(file);
    if (publicRoutes.has(file)) continue;
    assert.match(source, /getActor\(request\)/, `${file} must authenticate on the server`);
  }

  for (const file of [
    "app/api/users/route.ts", "app/api/clients/route.ts", "app/api/visits/route.ts",
    "app/api/attendance/route.ts", "app/api/locations/route.ts", "app/api/chat/route.ts",
    "app/api/tasks/route.ts", "app/api/notifications/route.ts", "app/api/admin-config/route.ts",
  ]) assert.match(await read(file), /requirePermission\(/, `${file} must enforce permissions`);
});

test("security controls cover token rotation, privacy, rate limiting, safe errors, and audit access", async () => {
  const [tokens, server, request, api, locations, chat, login, register] = await Promise.all([
    read("lib/tokens.ts"), read("server.ts"), read("lib/request.ts"), read("lib/api.ts"),
    read("app/api/locations/route.ts"), read("app/api/chat/route.ts"), read("app/api/local-login/route.ts"), read("app/api/register/route.ts"),
  ]);
  assert.match(tokens, /findOneAndUpdate\(/);
  assert.match(tokens, /reused\?\.revokedAt/);
  assert.match(tokens, /setIssuer\("harrington-crm"\)/);
  assert.match(tokens, /setAudience\("harrington-clients"\)/);
  assert.match(tokens, /updateMany\(\{ userId: reused\.userId, revokedAt: null/);
  assert.match(server, /helmet\(/);
  assert.match(server, /contentSecurityPolicy/);
  assert.match(server, /express-rate-limit/);
  assert.match(server, /\/api\/register/);
  assert.match(server, /Permissions-Policy/);
  assert.match(request, /process\.env\.NODE_ENV === "production"/);
  assert.match(api, /process\.env\.NODE_ENV === "production"/);
  assert.match(locations, /LOCATION_CURRENT_VIEW/);
  assert.match(locations, /LOCATION_HISTORY_VIEW/);
  assert.match(chat, /CHAT_CONVERSATION_OVERSIGHT_VIEW/);
  assert.match(login, /x-client-platform/);
  assert.match(register, /at least 12 characters/);
});

test("MySQL schema and seed paths are additive and non-destructive", async () => {
  const [schema, enterpriseSeed, runtime, packageFile] = await Promise.all([
    read("db/sql-schema.ts"), read("scripts/seed-enterprise.ts"), read("db/mysql.ts"), read("package.json"),
  ]);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS/);
  assert.doesNotMatch(schema, /DROP DATABASE|DROP TABLE|TRUNCATE TABLE/i);
  assert.doesNotMatch(enterpriseSeed, /DROP DATABASE|DROP TABLE|TRUNCATE TABLE/i);
  assert.match(enterpriseSeed, /upsert: true/);
  assert.match(runtime, /AUTO_SEED|autoSeed/);
  assert.match(packageFile, /db:schema/);
  assert.match(packageFile, /db:health/);
});

test("tracking disclosure, movement filtering, and native authentication stay aligned", async () => {
  const [ui, checkpoint, refresh, auth, models] = await Promise.all([
    readSourceTree("app/crm/enterprise"), read("app/api/locations/checkpoint/route.ts"), read("app/api/auth/refresh/route.ts"), read("lib/auth.ts"), read("db/models/enterprise.ts"),
  ]);
  assert.match(ui, /tracked continuously and recorded each time you move/i);
  assert.match(ui, /ActiveBrowserTracker/);
  assert.match(checkpoint, /minimumMovementMeters/);
  assert.match(checkpoint, /No significant movement since last checkpoint/);
  assert.match(refresh, /nativeRefreshToken/);
  assert.match(auth, /bearerToken\(request\)/);
  assert.match(models, /"ATTENDANCE_CHECKIN"/);
  assert.match(models, /"VISIT_START"/);
  assert.match(models, /"HEARTBEAT"/);
  assert.doesNotMatch(models, /"LIVE_TRACKING"/);
});

test("no obvious secrets or destructive database commands are committed", async () => {
  const candidates = [
    ".env.example", "README.md", "server.ts", "database/mysql-schema.sql", "scripts/seed-enterprise.ts",
  ];
  const joined = (await Promise.all(candidates.map(read))).join("\n");
  assert.doesNotMatch(joined, /mysql:\/\/[^\s:@]+:[^\s@]+@/i);
  const envSource = await read("lib/env.ts");
  assert.doesNotMatch(envSource, /["'`]mysql:\/\/(?!\$\{)[^"'`\s:@]+:[^"'`\s@]+@/i, "lib/env.ts must not contain a hard-coded MySQL URL literal");
  assert.doesNotMatch(joined, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/);
  assert.doesNotMatch(joined, /dropDatabase\s*\(/);
});
