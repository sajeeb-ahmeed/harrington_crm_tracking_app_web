import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "behavioral-test-secret-that-is-longer-than-thirty-two-characters";
process.env.ALLOWED_ORIGINS = "http://localhost:3000";
process.env.DATABASE_URL = "mysql://root:password@127.0.0.1:3306/harrington_behavioral_test";
process.env.DB_NAME = "harrington_behavioral_test";

const permissions = await import("../lib/permissions.ts");
const auth = await import("../lib/auth.ts");
const tokens = await import("../lib/tokens.ts");
const normalize = await import("../lib/normalize.ts");
const geo = await import("../lib/geo.ts");
const display = await import("../lib/display.ts");
const validation = await import("../lib/validation.ts");
const mysqlRuntime = await import("../db/mysql.ts");
const { z } = await import("zod");

test("MySQL loopback hosts resolve deterministically to IPv4 for Hostinger", () => {
  assert.equal(mysqlRuntime.normalizeDatabaseHost("localhost"), "127.0.0.1");
  assert.equal(mysqlRuntime.normalizeDatabaseHost("::1"), "127.0.0.1");
  assert.equal(mysqlRuntime.normalizeDatabaseHost("[::1]"), "127.0.0.1");
  assert.equal(mysqlRuntime.normalizeDatabaseHost("127.0.0.1"), "127.0.0.1");
  assert.equal(mysqlRuntime.normalizeDatabaseHost("mysql.example.com"), "mysql.example.com");
});

test("role normalization and sales-role compatibility are behavioral", () => {
  assert.equal(permissions.normalizeRole("USER"), "SALES_USER");
  assert.equal(permissions.normalizeRole("super_admin"), "SUPER_ADMIN");
  assert.equal(permissions.normalizeRole("unknown"), "SALES_USER");
  assert.equal(permissions.isSalesRole("USER"), true);
  assert.equal(permissions.isSalesRole("SALES_USER"), true);
  assert.equal(permissions.isSalesRole("ADMIN"), false);
});



test("default role matrix keeps organization, team, and self scopes separated", () => {
  assert.equal(permissions.DEFAULT_ROLES.SUPER_ADMIN.dataScope, "ORGANIZATION");
  assert.equal(permissions.DEFAULT_ROLES.ADMIN.dataScope, "ORGANIZATION");
  assert.equal(permissions.DEFAULT_ROLES.SALES_MANAGER.dataScope, "TEAM");
  assert.equal(permissions.DEFAULT_ROLES.SALES_USER.dataScope, "SELF");
  assert.ok(permissions.DEFAULT_ROLES.SUPER_ADMIN.permissions.includes(permissions.PERMISSIONS.ROLES_MANAGE));
  assert.ok(permissions.DEFAULT_ROLES.SALES_MANAGER.permissions.includes(permissions.PERMISSIONS.VISITS_UPDATE));
  assert.ok(permissions.DEFAULT_ROLES.SALES_MANAGER.permissions.includes(permissions.PERMISSIONS.ATTENDANCE_CHECKIN));
  assert.ok(permissions.DEFAULT_ROLES.SALES_MANAGER.permissions.includes(permissions.PERMISSIONS.ATTENDANCE_CHECKOUT));
  assert.ok(!permissions.DEFAULT_ROLES.SALES_USER.permissions.includes(permissions.PERMISSIONS.USERS_UPDATE));
  assert.ok(!permissions.DEFAULT_ROLES.ACCOUNTS.permissions.includes(permissions.PERMISSIONS.CATALOGS_MANAGE));
});

test("permission allow and deny overrides are deterministic and deny wins", () => {
  const result = permissions.applyPermissionOverrides(
    [permissions.PERMISSIONS.CLIENTS_VIEW, permissions.PERMISSIONS.VISITS_VIEW],
    [permissions.PERMISSIONS.CLIENTS_CREATE, "CUSTOM.PERMISSION"],
    [permissions.PERMISSIONS.VISITS_VIEW, "custom.permission"],
  );
  assert.deepEqual(result, [permissions.PERMISSIONS.CLIENTS_CREATE, permissions.PERMISSIONS.CLIENTS_VIEW]);
});

test("authorization helpers enforce allow and deny behavior", () => {
  const actor = { permissions: [permissions.PERMISSIONS.CLIENTS_VIEW] };
  assert.equal(auth.hasPermission(actor, permissions.PERMISSIONS.CLIENTS_VIEW), true);
  assert.equal(auth.hasPermission(actor, permissions.PERMISSIONS.CLIENTS_UPDATE), false);
  assert.doesNotThrow(() => auth.requirePermission(actor, permissions.PERMISSIONS.CLIENTS_VIEW));
  assert.throws(
    () => auth.requirePermission(actor, permissions.PERMISSIONS.CLIENTS_UPDATE),
    (error) => error instanceof auth.AccessError && error.status === 403,
  );
});

test("access tokens sign, verify, reject tampering, and carry session version", async () => {
  const token = await tokens.createAccessToken({
    id: "user-1",
    email: "ADMIN@HARRINGTON.LOCAL",
    role: "SUPER_ADMIN",
    sessionVersion: 7,
  });
  const claims = await tokens.verifyAccessToken(token);
  assert.equal(claims?.sub, "user-1");
  assert.equal(claims?.email, "admin@harrington.local");
  assert.equal(claims?.role, "SUPER_ADMIN");
  assert.equal(claims?.sessionVersion, 7);
  assert.equal(await tokens.verifyAccessToken(`${token.slice(0, -2)}xx`), null);
  const { SignJWT } = await import("jose");
  const expired = await new SignJWT({
    email: "admin@harrington.local",
    role: "SUPER_ADMIN",
    tokenType: "access",
    sessionVersion: 7,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject("user-1")
    .setIssuer("harrington-crm")
    .setAudience("harrington-clients")
    .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 300)
    .sign(new TextEncoder().encode(process.env.SESSION_SECRET));
  assert.equal(await tokens.verifyAccessToken(expired), null);
  assert.equal(tokens.hashToken("same"), tokens.hashToken("same"));
  assert.notEqual(tokens.hashToken("same"), tokens.hashToken("different"));
});



test("local password hashing, signed sessions, and cookie parsing execute", async () => {
  const localAuth = await import("../lib/local-auth.ts");
  const password = await localAuth.hashLocalPassword("ChangeMe123!");
  assert.equal(await localAuth.verifyLocalPassword("ChangeMe123!", password.hash, password.salt), true);
  assert.equal(await localAuth.verifyLocalPassword("WrongPassword!", password.hash, password.salt), false);

  const session = await localAuth.createLocalSession("ADMIN@HARRINGTON.LOCAL");
  assert.equal(await localAuth.verifyLocalSession(session), "admin@harrington.local");
  assert.equal(await localAuth.verifyLocalSession(`${session.slice(0, -1)}x`), null);
  const request = new Request("http://localhost/test", {
    headers: { cookie: `other=value; ${localAuth.LOCAL_SESSION_COOKIE}=${encodeURIComponent(session)}` },
  });
  assert.equal(localAuth.readCookie(request, localAuth.LOCAL_SESSION_COOKIE), session);
});

test("request pagination and bearer parsing enforce safe bounds", async () => {
  const requestHelpers = await import("../lib/request.ts");
  assert.equal(requestHelpers.bearerToken(new Request("http://localhost", { headers: { authorization: "Bearer token-123" } })), "token-123");
  assert.equal(requestHelpers.bearerToken(new Request("http://localhost", { headers: { authorization: "Basic abc" } })), null);
  const page = requestHelpers.paginationRequest(new URL("http://localhost?limit=999&page=3"), 20, 100);
  assert.deepEqual(page, { enabled: true, page: 3, limit: 100, skip: 200 });
  assert.deepEqual(requestHelpers.paginationMeta(page, 251), { page: 3, limit: 100, total: 251, totalPages: 3 });
  assert.equal(requestHelpers.sortDirection("asc"), 1);
  assert.equal(requestHelpers.sortDirection("anything"), -1);
});

test("normalization handles Bangladesh contact data and regex metacharacters", () => {
  assert.equal(normalize.normalizeBusinessName(" Harrington & Co. Limited "), "harrington and");
  assert.equal(normalize.normalizeEmail(" SALES@Example.COM "), "sales@example.com");
  assert.equal(normalize.normalizePhone("01712-345678"), "+8801712345678");
  assert.equal(normalize.normalizePhone("+880 1712 345678"), "+8801712345678");
  assert.equal(normalize.escapeRegex("a+b(c)[d]"), "a\\+b\\(c\\)\\[d\\]");
  assert.equal(normalize.similarity("harrington", "harrington"), 1);
  assert.ok(normalize.similarity("harrington", "harington") > 0.8);
});

test("geolocation validation and distance calculations execute", () => {
  const now = new Date();
  const point = geo.normalizeGeo({ latitude: 23.7465, longitude: 90.3760, accuracy: 15, capturedAt: now });
  assert.equal(point.latitude, 23.7465);
  assert.throws(() => geo.normalizeGeo({ latitude: 91, longitude: 90, accuracy: 1 }), /Latitude/);
  assert.throws(() => geo.normalizeGeo({ latitude: 23, longitude: 181, accuracy: 1 }), /Longitude/);
  assert.equal(geo.distanceMeters({ latitude: 23, longitude: 90 }, { latitude: 23, longitude: 90 }), 0);
  assert.ok(geo.distanceMeters({ latitude: 23.7465, longitude: 90.3760 }, { latitude: 23.7500, longitude: 90.3800 }) > 0);
  assert.equal(geo.businessDate(new Date("2026-07-22T18:30:00.000Z")), "2026-07-23");
});

test("display helpers remain null-safe and stable", () => {
  assert.equal(display.displayText(null), "—");
  assert.equal(display.displayName(null, "Fallback Name"), "Fallback Name");
  assert.equal(display.initials("Managing Director"), "MD");
  assert.equal(display.initials(undefined), "UT");
  assert.equal(display.stableRecordKey("user", null, "EMP-1"), "user:EMP-1");
  assert.equal(display.documentIdText({ toString: () => "abc123" }), "abc123");
});

test("Zod request validation returns typed data and useful issues", async () => {
  const schema = z.object({ name: z.string().trim().min(2), count: z.number().int().positive() }).strict();
  const valid = await validation.parseJsonBody(new Request("http://localhost/test", {
    method: "POST",
    body: JSON.stringify({ name: "  Basin  ", count: 2 }),
    headers: { "content-type": "application/json" },
  }), schema);
  assert.deepEqual(valid, { name: "Basin", count: 2 });

  await assert.rejects(
    validation.parseJsonBody(new Request("http://localhost/test", {
      method: "POST",
      body: JSON.stringify({ name: "", count: 0 }),
      headers: { "content-type": "application/json" },
    }), schema),
    (error) => error instanceof validation.RequestValidationError && error.status === 400 && error.issues.length >= 1,
  );
});



test("visit domain rules derive lifecycle and catalog behavior without HTTP coupling", async () => {
  const visitRules = await import("../lib/domain/visit-rules.ts");
  assert.equal(visitRules.validDateOnly("2026-02-29"), null);
  assert.equal(visitRules.validDateOnly("2026-07-23"), "2026-07-23");
  assert.equal(visitRules.deriveVisitStatus("Planned", ""), "PLANNED");
  assert.equal(visitRules.deriveVisitStatus("Successful", "Send quotation"), "FOLLOW_UP");
  assert.equal(visitRules.deriveVisitStatus("Successful", ""), "COMPLETED");
  assert.deepEqual(visitRules.parseCatalogInput({ visitedWithCatalog: false }, "Receiver"), {
    visitedWithCatalog: false, catalogAction: "NONE", catalogType: null, catalogReceiver: null, catalogDistributionNote: null,
  });
  assert.deepEqual(visitRules.parseCatalogInput({
    visitedWithCatalog: true, catalogAction: "DISTRIBUTED", catalogType: "Signature 2026", catalogReceiver: "Ayesha",
  }, "Receiver"), {
    visitedWithCatalog: true, catalogAction: "DISTRIBUTED", catalogType: "Signature 2026", catalogReceiver: "Ayesha", catalogDistributionNote: null,
  });
  assert.equal(visitRules.parseCatalogInput({ visitedWithCatalog: "false", catalogAction: "DISTRIBUTED" }, "Receiver").catalogAction, "NONE");
});

test("PATCH schemas preserve omitted fields instead of injecting empty defaults", async () => {
  const schemas = await import("../lib/schemas.ts");
  const clientPatch = schemas.ClientPatchBody.parse({ id: "client-1", notes: "Updated note" });
  assert.deepEqual(clientPatch, { id: "client-1", notes: "Updated note" });
  assert.equal("website" in clientPatch, false);

  const visitPatch = schemas.VisitPatchBody.parse({ id: "visit-1", status: "COMPLETED" });
  assert.deepEqual(visitPatch, { id: "visit-1", status: "COMPLETED" });
  assert.equal("followUpDate" in visitPatch, false);
});

test("public error responses preserve safe client errors and sanitize server failures", async () => {
  const { publicErrorResult } = await import("../lib/http-errors.ts");
  assert.deepEqual(
    publicErrorResult({ status: 400, message: "Invalid client", issues: [{ path: "phone" }] }, { requestId: "req-1", production: true }),
    { status: 400, body: { error: "Invalid client", requestId: "req-1", issues: [{ path: "phone" }] } },
  );
  assert.deepEqual(
    publicErrorResult(new Error("database credentials leaked"), { requestId: "req-2", production: true }),
    { status: 500, body: { error: "The request could not be completed.", requestId: "req-2" } },
  );
});

test("client validation accepts normalized Bangladesh mobiles and rejects foreign/invalid numbers", async () => {
  const { ClientCreateBody } = await import("../lib/schemas.ts");
  const valid = ClientCreateBody.parse({
    businessName: "Harrington Test Client",
    contactName: "Ayesha Rahman",
    email: "ayesha@example.com",
    phone: "01712-345678",
    location: "Dhaka",
    address: "Hatirpool, Dhaka",
    businessType: "Architect",
    clientType: "Potential",
  });
  assert.equal(valid.phone, "01712-345678");
  assert.throws(() => ClientCreateBody.parse({ ...valid, phone: "+14155552671" }));
});

test("SQL JSON writes avoid incompatible server prepared-statement caching", async () => {
  const sqlModel = await readFile(new URL("../db/sql-model.ts", import.meta.url), "utf8");
  assert.match(sqlModel, /activeConnection\(\)\.query\(sql, \[key\.slice/);
  assert.doesNotMatch(sqlModel, /activeConnection\(\)\.execute\(sql, \[key\.slice/);
});
