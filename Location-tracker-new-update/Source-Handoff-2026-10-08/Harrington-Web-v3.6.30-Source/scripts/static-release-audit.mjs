import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(process.cwd());
const failures = [];
const passes = [];
const warnings = [];

function pass(label) { passes.push(label); console.log(`PASS ${label}`); }
function fail(label, detail) { failures.push({ label, detail }); console.error(`FAIL ${label}${detail ? ` · ${detail}` : ""}`); }
function warn(label, detail) { warnings.push({ label, detail }); console.warn(`WARN ${label}${detail ? ` · ${detail}` : ""}`); }
function read(relative) { return fs.readFileSync(path.join(root, relative), "utf8"); }
function exists(relative) { return fs.existsSync(path.join(root, relative)); }
function walk(directory) {
  const output = [];
  if (!fs.existsSync(directory)) return output;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (["node_modules", ".next", ".git", "coverage", "dist", "qa-artifacts", "backups"].includes(entry.name) || entry.name.startsWith("dist-production")) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(full));
    else output.push(full);
  }
  return output;
}
function relative(file) { return path.relative(root, file).replaceAll(path.sep, "/"); }
function readTreeSource(relativeDirectory, extensions = [".ts", ".tsx"]) {
  return walk(path.join(root, relativeDirectory))
    .filter((file) => extensions.includes(path.extname(file)))
    .sort()
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n");
}

const packageJson = JSON.parse(read("package.json"));
const requiredScripts = [
  "dev", "build", "start", "typecheck", "lint", "test", "db:migrate", "db:schema", "db:health", "db:import-mongo", "db:reconcile-mysql", "db:verify", "qa:api", "qa:static", "qa:green", "audit:prod",
];
const missingScripts = requiredScripts.filter((key) => !packageJson.scripts?.[key]);
if (missingScripts.length) fail("Required release scripts", missingScripts.join(", "));
else pass("Required release scripts");

const scriptFileChecks = Object.entries(packageJson.scripts || {})
  .filter(([, command]) => typeof command === "string" && /(?:tsx|node)\s+(?:--[^ ]+\s+)*scripts\//.test(command))
  .map(([name, command]) => {
    const match = String(command).match(/scripts\/[A-Za-z0-9._-]+/);
    return { name, file: match?.[0] || "" };
  })
  .filter(({ file }) => file && !exists(file));
if (scriptFileChecks.length) fail("Script target existence", scriptFileChecks.map(({ name, file }) => `${name} -> ${file}`).join(", "));
else pass("Script target existence");

if (packageJson.private !== true) fail("Private package protection", "package.json must set private=true");
else pass("Private package protection");
if (!exists("package-lock.json")) warn("Committed dependency lockfile", "Generate and commit package-lock.json with npm install as soon as the package registry is reachable; CI temporarily falls back to npm install.");
else pass("Committed dependency lockfile");
if (!exists(".github/workflows/ci.yml")) fail("Continuous integration workflow", ".github/workflows/ci.yml is required.");
else pass("Continuous integration workflow");
if (!String(packageJson.engines?.node || "").includes("22")) warn("Node engine", `Configured engine is ${packageJson.engines?.node || "missing"}; Node 22 is the verified target.`);
else pass("Node 22 engine declaration");

const dependencyBaseline = { next: "16.3.5", express: "4.22.2", sharp: "0.35.4", pino: "10.3.1", "pino-http": "11.0.0", "socket.io": "4.8.3", "socket.io-client": "4.8.3", mysql2: "3.24.4" };
const staleDependencies = Object.entries(dependencyBaseline).filter(([name, version]) => packageJson.dependencies?.[name] !== version).map(([name, version]) => `${name} expected ${version}, found ${packageJson.dependencies?.[name] || "missing"}`);
if (staleDependencies.length) fail("Security dependency baseline", staleDependencies.join("; "));
else pass("Security dependency baseline");

const hostingerBuildDependencies = [
  "@tailwindcss/postcss", "tailwindcss", "postcss", "typescript", "tsx", "cross-env",
  "@types/node", "@types/react", "@types/react-dom", "@types/cors", "@types/express", "@types/leaflet",
];
const missingHostingerBuildDependencies = hostingerBuildDependencies.filter((name) => !packageJson.dependencies?.[name]);
if (missingHostingerBuildDependencies.length) fail("Hostinger production-build dependency coverage", missingHostingerBuildDependencies.join(", "));
else pass(`Hostinger production-build dependency coverage (${hostingerBuildDependencies.length})`);

if (!packageJson.dependencies?.mysql2 || packageJson.dependencies?.mongoose || packageJson.dependencies?.mongodb) {
  fail("MySQL-only runtime", "mysql2 must be present and MongoDB runtime packages must be removed.");
} else if (!/DB_HOST=127\.0\.0\.1/.test(read("HOSTINGER-ENV.example")) || !/u750252742_harrington/.test(read("HOSTINGER-ENV.example"))) {
  fail("Hostinger MySQL target", "Hostinger database environment template is incomplete.");
} else pass("Hostinger MySQL target");

const behavioralTests = ["tests/behavioral-core.test.mjs", "tests/integration-catalog-auth.test.mjs"];
const missingBehavioralTests = behavioralTests.filter((file) => !exists(file));
if (missingBehavioralTests.length) fail("Behavioral test coverage", missingBehavioralTests.join(", "));
else {
  const testSource = behavioralTests.map(read).join("\n");
  const requiredImports = ["lib/permissions", "lib/tokens", "lib/normalize", "lib/geo", "app/api/visits"];
  const missingImports = requiredImports.filter((moduleName) => !testSource.includes(moduleName));
  if (missingImports.length) fail("Behavioral test coverage", `Missing executed modules: ${missingImports.join(", ")}`);
  else pass("Behavioral test coverage");
}

const frontendArchitectureFiles = [
  "app/crm/HarringtonApp.tsx",
  "app/crm/components/shell/WorkspaceContent.tsx",
  "app/crm/features/clients/ClientsView.tsx",
  "app/crm/features/visits/VisitsView.tsx",
  "app/crm/features/catalogs/CatalogsView.tsx",
  "app/crm/enterprise/AttendanceWorkspace.tsx",
  "app/styles/base.css",
  "app/styles/enterprise.css",
  "tests/frontend-component-architecture.test.mjs",
];
const missingFrontendArchitecture = frontendArchitectureFiles.filter((file) => !exists(file));
if (missingFrontendArchitecture.length) fail("Feature-based frontend architecture", missingFrontendArchitecture.join(", "));
else {
  const oversizedComponents = walk(path.join(root, "app", "crm"))
    .filter((file) => /\.tsx$/.test(file))
    .map((file) => ({ file, lines: fs.readFileSync(file, "utf8").split("\n").length }))
    .filter(({ file, lines }) => lines > (file.endsWith(`${path.sep}HarringtonApp.tsx`) ? 900 : 500));
  if (oversizedComponents.length) fail("Feature-based frontend architecture", oversizedComponents.map(({ file, lines }) => `${relative(file)} (${lines})`).join(", "));
  else pass("Feature-based frontend architecture");
}

const zodRouteCount = walk(path.join(root, "app", "api")).filter((file) => file.endsWith(`${path.sep}route.ts`) && /parseJsonBody|z\.object/.test(fs.readFileSync(file, "utf8"))).length;
if (zodRouteCount < 4) fail("Central request validation", `Expected Zod validation in at least 4 core routes, found ${zodRouteCount}.`);
else pass(`Central request validation (${zodRouteCount} core routes)`);

if (!packageJson.dependencies?.pino || !packageJson.dependencies?.["pino-http"] || !/pinoHttp/.test(read("server.ts"))) fail("Structured request logging", "Pino and pino-http must be wired into the custom server.");
else pass("Structured request logging");

const customServerSource = read("server.ts");
if (!/app\.js/.test(String(packageJson.scripts?.start || "")) || !/build:server/.test(String(packageJson.scripts?.build || "")) || !/new SocketIOServer/.test(customServerSource) || !/\/api\/realtime-health/.test(customServerSource)) {
  fail("Realtime production runtime", "Production build/start must bundle and run the custom Socket.IO server and expose its readiness endpoint.");
} else pass("Realtime production runtime");

const hostingerLauncher = read("app.js");
if (!/void import\(["']\.\/dist\/server\.mjs["']\)/.test(hostingerLauncher) || /^\s*await\s+import\(/m.test(hostingerLauncher) || /tsx\/esm/.test(hostingerLauncher) || !/esbuild server\.ts/.test(String(packageJson.scripts?.["build:server"] || ""))) {
  fail("Hostinger require-safe launcher", "The LiteSpeed entry file must load a build-time JavaScript bundle without top-level await or runtime tsx/esbuild.");
} else pass("Hostinger require-safe launcher");

if (!read("lib/release.ts").includes(`APP_VERSION = "${packageJson.version}"`)) {
  fail("Release version consistency", "The public health version must match package.json.");
} else pass("Release version consistency");
if (!read("HOSTINGER-SOURCE-MARKER.txt").includes(`Application version: ${packageJson.version}`)) {
  fail("Hostinger source marker version", "The uploaded source marker must match package.json.");
} else pass("Hostinger source marker version");

const nextConfigSource = read("next.config.ts");
if (
  !/const productionAssetPrefix = `\/__harrington-assets\/v\$\{releaseVersion\}`/.test(nextConfigSource)
  || !/assetPrefix: process\.env\.NODE_ENV === "production" \? productionAssetPrefix : undefined/.test(nextConfigSource)
  || !/generateBuildId: async \(\) => `harrington-v\$\{releaseVersion\}`/.test(nextConfigSource)
) {
  fail("Release-versioned immutable asset namespace", "Production JS/CSS must use a release-specific URL namespace so poisoned CDN/browser cache cannot cross deployments.");
} else pass("Release-versioned immutable asset namespace");

const envExample = read(".env.example");
const requiredEnvKeys = [
  "DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD", "SESSION_SECRET", "ALLOW_LOCAL_AUTH", "AUTO_SEED", "ALLOWED_ORIGINS",
  "LOCATION_TRACKING_INTERVAL_SECONDS", "LOCATION_MINIMUM_MOVEMENT_METERS", "LOCATION_RETENTION_DAYS",
  "QA_BASE_URL", "QA_EMAIL", "QA_PASSWORD", "ALLOW_QA_MUTATIONS", "ALLOW_DEMO_SEED", "TRUST_PROXY_HOPS", "STRICT_ORIGIN_CHECK",
  "LOGIN_RATE_LIMIT_WINDOW_MINUTES", "LOGIN_IDENTITY_FAILURE_LIMIT", "LOGIN_NETWORK_FAILURE_LIMIT",
];
const missingEnv = requiredEnvKeys.filter((key) => !new RegExp(`^${key}=`, "m").test(envExample));
if (missingEnv.length) fail("Environment template completeness", missingEnv.join(", "));
else pass("Environment template completeness");

const sourceFiles = walk(root).filter((file) => {
  const rel = relative(file);
  if (rel === ".env.local" || rel.startsWith(".env.")) return false;
  return /\.(?:ts|tsx|js|mjs|cjs|json|md|cmd|css)$/i.test(rel);
});
const secretPatterns = [
  /mysql:\/\/[^\s/:]+:[^\s@]+@/i,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /SESSION_SECRET\s*=\s*(?!your-|$)[A-Za-z0-9+/=_-]{32,}/i,
];
const secretScan = sourceFiles
  .filter((file) => ![".env.example", "HOSTINGER-ENV.example", "HOSTINGER-MYSQL-ENV.example", "lib/env.ts"].includes(relative(file)) && !relative(file).startsWith("tests/"))
  .map((file) => `\n/* ${relative(file)} */\n${fs.readFileSync(file, "utf8")}`).join("\n");
const secretHit = secretPatterns.find((pattern) => pattern.test(secretScan));
if (secretHit) fail("Committed secret scan", String(secretHit));
else pass("Committed secret scan");

const destructivePatterns = [
  /\.dropDatabase\s*\(/,
  /\.dropCollection\s*\(/,
  /\.syncIndexes\s*\(/,
  /\.dropIndex(?:es)?\s*\(/,
];
const destructiveHits = [];
for (const file of sourceFiles.filter((file) => /\.(?:ts|tsx|js|mjs|cjs)$/.test(file) && relative(file) !== "scripts/static-release-audit.mjs")) {
  const content = fs.readFileSync(file, "utf8");
  for (const pattern of destructivePatterns) if (pattern.test(content)) destructiveHits.push(`${relative(file)}:${pattern}`);
}
if (destructiveHits.length) fail("Destructive database operation scan", destructiveHits.join("; "));
else pass("Destructive database operation scan");

const unsafeRegexHits = [];
for (const file of sourceFiles.filter((file) => /\.(?:ts|tsx)$/.test(file))) {
  const content = fs.readFileSync(file, "utf8");
  if (/\$regex\s*:\s*(?:search|query|term)\b/.test(content) || /new RegExp\((?:search|query|term)\s*[,)]/.test(content)) {
    unsafeRegexHits.push(relative(file));
  }
}
if (unsafeRegexHits.length) fail("Regex injection protection", unsafeRegexHits.join(", "));
else pass("Regex injection protection");

const apiRoutes = walk(path.join(root, "app", "api")).filter((file) => file.endsWith(`${path.sep}route.ts`));
const publicRoutes = new Set([
  "app/api/health/route.ts",
  "app/api/local-login/route.ts",
  "app/api/register/route.ts",
  "app/api/auth/refresh/route.ts",
  "app/api/mobile/release/route.ts",
]);
const unprotected = [];
for (const file of apiRoutes) {
  const rel = relative(file);
  if (publicRoutes.has(rel)) continue;
  const content = fs.readFileSync(file, "utf8");
  if (!/\bgetActor\s*\(/.test(content) && !/\bverifyAccessToken\s*\(/.test(content)) unprotected.push(rel);
}
if (unprotected.length) fail("Protected API authentication coverage", unprotected.join(", "));
else pass(`Protected API authentication coverage (${apiRoutes.length - publicRoutes.size} protected routes)`);

const permissionExceptions = new Set([
  "app/api/auth/session/route.ts",
  "app/api/profile/route.ts",
]);
const noAuthorization = [];
for (const file of apiRoutes) {
  const rel = relative(file);
  if (publicRoutes.has(rel) || permissionExceptions.has(rel)) continue;
  const content = fs.readFileSync(file, "utf8");
  if (!/\b(?:requirePermission|hasPermission|requireRole|dataScope|scopedEmployeeIds)\b/.test(content)) noAuthorization.push(rel);
}
if (noAuthorization.length) fail("Protected API authorization coverage", noAuthorization.join(", "));
else pass("Protected API authorization coverage");

const paginatedRoutes = ["users", "clients", "visits", "follow-ups", "catalogs", "tasks", "notifications", "audit-logs"];
const paginationMissing = paginatedRoutes.filter((name) => {
  const content = read(`app/api/${name}/route.ts`);
  return !/paginationRequest|parsePositiveInt/.test(content) || !/pagination/.test(content);
});
if (paginationMissing.length) fail("High-volume API pagination", paginationMissing.join(", "));
else pass("High-volume API pagination");

const qaSafety = read("scripts/qa-safety.ts");
const mutatingScripts = ["scripts/api-smoke.ts", "scripts/seed.ts", "scripts/seed-enterprise.ts"];
const unsafeQaScripts = mutatingScripts.filter((relativePath) => {
  const content = read(relativePath);
  return !/assertQaDatabase|assertDemoSeedAllowed/.test(content);
});
if (!/SAFE_DATABASE_PATTERN/.test(qaSafety) || unsafeQaScripts.length) fail("QA mutation safeguards", unsafeQaScripts.join(", ") || "safe database pattern missing");
else pass("QA mutation safeguards");

const mysqlMigrationFiles = ["database/mysql-schema.sql", "db/mysql.ts", "db/sql-schema.ts", "db/sql-model.ts", "scripts/mysql/import-mongodb-export.ts", "scripts/mysql/reconcile.ts"];
const missingMysqlMigrationFiles = mysqlMigrationFiles.filter((file) => !exists(file));
if (missingMysqlMigrationFiles.length) fail("MySQL migration readiness", missingMysqlMigrationFiles.join(", "));
else if (!/CREATE TABLE IF NOT EXISTS `crm_users`/.test(read("database/mysql-schema.sql")) || !/withTransaction/.test(read("db/mysql.ts"))) {
  fail("MySQL migration readiness", "Schema or transactional adapter is incomplete.");
} else pass("MySQL migration readiness");

const hardeningContracts = [
  ["Registration file signature validation", /PROFILE_IMAGE_TYPES/.test(read("app/api/register/route.ts")) && /hasValidFileSignature/.test(read("app/api/register/route.ts"))],
  ["Immediate session invalidation", /sessionVersion/.test(read("lib/tokens.ts")) && /sessionVersion/.test(read("lib/auth.ts")) && /\$inc:\s*\{ sessionVersion: 1 \}/.test(read("app/api/users/route.ts"))],
  ["Trusted client IP boundary", /x-harrington-client-ip/.test(read("server.ts")) && !/x-forwarded-for/.test(read("lib/request.ts"))],
  ["Minimal public health response", !/databaseState|connection\.name/.test(read("app/api/health/route.ts"))],
  ["Stale GPS rejection", /within two minutes of server time/.test(read("lib/domain/checkpoint-tracking.ts"))],
  ["Attendance timestamp ordering", /cannot be earlier than check-in time/.test(read("app/api/attendance/route.ts"))],
  ["Task assignee validation", /Choose at least one task assignee/.test(read("app/api/tasks/route.ts"))],
  ["Secure catalog code randomness", /randomBytes/.test(read("app/api/visits/route.ts")) && !/Math\.random/.test(read("app/api/visits/route.ts"))],
];
const failedHardening = hardeningContracts.filter(([, ok]) => !ok).map(([label]) => label);
if (failedHardening.length) fail("Security hardening contracts", failedHardening.join(", "));
else pass(`Security hardening contracts (${hardeningContracts.length})`);

const appSource = readTreeSource("app/crm");
const displaySource = read("lib/display.ts");
const runtimeContracts = [
  ["Null-safe avatar initials", /function initials\(value: unknown/.test(displaySource) && /displayName\(name\)/.test(appSource)],
  ["Stable team-user list keys", /stableRecordKey\("team-user"/.test(appSource) && /stableRecordKey\("mobile-team-user"/.test(appSource)],
  ["Two-option client type", /CLIENT_TYPES = \["Potential", "Non Potential"\]/.test(appSource)],
  ["Optimized static branding", /import Image from "next\/image"/.test(appSource) && (appSource.match(/<img/g) || []).length <= 1],
  ["Declared profile loading state", /function StatePanel\(/.test(appSource) && /<StatePanel title="Loading your profile"/.test(appSource) && !/profile\?\.updatedAt/.test(appSource)],
];
const failedRuntimeContracts = runtimeContracts.filter(([, ok]) => !ok).map(([label]) => label);
if (failedRuntimeContracts.length) fail("Frontend runtime hardening", failedRuntimeContracts.join(", "));
else pass(`Frontend runtime hardening (${runtimeContracts.length})`);

const docs = [
  "README.md",
  "HOSTINGER-PRODUCTION-DEPLOY.md",
  "HOSTINGER-MYSQL-MIGRATION-GUIDE.md",
  "PRODUCTION-VERIFICATION.md",
  "RELEASE-NOTES-v3.2.5-AUTH-GATE.md",
];
const missingDocs = docs.filter((file) => !exists(file) || fs.statSync(path.join(root, file)).size < 200);
if (missingDocs.length) fail("Release documentation", missingDocs.join(", "));
else pass("Release documentation");

const requiredUiTokens = ["focus-visible", "prefers-reduced-motion", "min-height: 44px", "@media"];
const css = `${read("app/globals.css")}\n${readTreeSource("app/styles", [".css"])}`;
const missingUiTokens = requiredUiTokens.filter((token) => !css.includes(token));
if (missingUiTokens.length) fail("Accessibility and responsive design tokens", missingUiTokens.join(", "));
else pass("Accessibility and responsive design tokens");

const summary = {
  audit: "Harrington CRM static release audit",
  generatedAt: new Date().toISOString(),
  passCount: passes.length,
  warningCount: warnings.length,
  failureCount: failures.length,
  result: failures.length ? "FAIL" : "PASS",
  failures,
  warnings,
};
console.log(JSON.stringify(summary, null, 2));
if (failures.length) process.exit(1);
