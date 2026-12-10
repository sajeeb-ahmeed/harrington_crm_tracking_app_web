import assert from "node:assert/strict";
import test, { after, before } from "node:test";

const qaDatabaseName = process.env.MYSQL_TEST_DB_NAME?.trim() || "";
const databaseUrl = process.env.MYSQL_TEST_DATABASE_URL?.trim() || (
  qaDatabaseName && process.env.DB_HOST && process.env.DB_USER
    ? `mysql://${encodeURIComponent(process.env.DB_USER)}:${encodeURIComponent(process.env.DB_PASSWORD || "")}@${process.env.DB_HOST}:${process.env.DB_PORT || "3306"}/${encodeURIComponent(qaDatabaseName)}`
    : ""
);
const enabled = /(?:_test|_qa)(?:\?|$)/i.test(databaseUrl);
let modules;

before(async () => {
  if (!enabled) return;
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = databaseUrl;
  process.env.DB_NAME = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
  process.env.SESSION_SECRET = "integration-test-session-secret-longer-than-thirty-two-characters";
  process.env.ALLOWED_ORIGINS = "http://localhost:3000";
  process.env.ALLOW_LOCAL_AUTH = "true";
  process.env.AUTO_SEED = "false";
  process.env.ENTERPRISE_DEMO_SEED = "false";

  const database = await import("../db/mysql.ts");
  const models = await import("../db/models/index.ts");
  const permissionModule = await import("../lib/permissions.ts");
  const localAuth = await import("../lib/local-auth.ts");
  const tokenModule = await import("../lib/tokens.ts");
  const loginRoute = await import("../app/api/local-login/route.ts");
  const refreshRoute = await import("../app/api/auth/refresh/route.ts");
  const visitRoute = await import("../app/api/visits/route.ts");
  const clientRoute = await import("../app/api/clients/route.ts");

  await database.connectDatabase();
  for (const model of [...models.allModels].reverse()) await model.deleteMany({});
  await permissionModule.ensurePermissionDefinitions();

  const now = new Date();
  await models.User.create({ id: "admin-1", employeeId: "EMP-ADMIN-1", name: "Managing Director", email: "admin@harrington.local", phone: "+8801700000001", location: "Dhaka", territory: "Dhaka", manager: null, designation: "Managing Director", department: "MANAGEMENT", bio: "", role: "SUPER_ADMIN", roleKey: "SUPER_ADMIN", managerUserId: null, departmentId: null, permissionAllow: [], permissionDeny: [], status: "ACTIVE", photoKey: null, lastActiveAt: null, sessionInvalidBefore: null, sessionVersion: 0, createdAt: now, updatedAt: now });
  await models.User.create({ id: "sales-1", employeeId: "EMP-SALES-1", name: "Sales Executive", email: "sales@harrington.local", phone: "+8801700000002", location: "Dhaka", territory: "Dhaka", manager: "Managing Director", designation: "Sales Executive", department: "SALES", bio: "", role: "SALES_USER", roleKey: "SALES_USER", managerUserId: "admin-1", departmentId: null, permissionAllow: [], permissionDeny: [], status: "ACTIVE", photoKey: null, lastActiveAt: null, sessionInvalidBefore: null, sessionVersion: 0, createdAt: now, updatedAt: now });
  const password = await localAuth.hashLocalPassword("ChangeMe123!");
  await models.Credential.create({ userId: "admin-1", email: "admin@harrington.local", passwordHash: password.hash, passwordSalt: password.salt, failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null, passwordChangedAt: now, createdAt: now, updatedAt: now });
  await models.Client.create({ id: "client-1", businessName: "Atlas Architecture Limited", normalizedName: "atlas architecture", contactName: "Ayesha Rahman", email: "ayesha@atlas.example", normalizedEmail: "ayesha@atlas.example", phone: "+8801712345678", normalizedPhone: "+8801712345678", location: "Dhaka", address: "Hatirpool, Dhaka", businessType: "Architect", clientType: "Potential", contactDesignation: "Principal Architect", website: "", notes: "", ownerUserId: "sales-1", status: "ACTIVE", createdAt: now, updatedAt: now });
  const checkInLocation = { latitude: 23.8103, longitude: 90.4125, accuracy: 20, capturedAt: now, positionSource: "gps", foreground: true };
  await models.AttendanceSession.create({ id: "attendance-sales-1", employeeId: "sales-1", date: "2026-08-24", checkInTime: now, checkInLocation, checkOutTime: null, checkOutLocation: null, status: "OPEN", closureType: "MANUAL", workingDurationMinutes: 0, trackingSessionId: "tracking-sales-1", notes: "Integration fixture", createdAt: now, updatedAt: now });
  await models.TrackingSession.create({ id: "tracking-sales-1", employeeId: "sales-1", attendanceSessionId: "attendance-sales-1", startedAt: now, stoppedAt: null, status: "ACTIVE", intervalSeconds: 300, minimumMovementMeters: 25, lastLocation: null, lastPersistedAt: null, createdAt: now, updatedAt: now });
  modules = { database, models, tokenModule, loginRoute, refreshRoute, visitRoute, clientRoute };
});

after(async () => {
  if (!modules?.database) return;
  try {
    for (const model of [...modules.models.allModels].reverse()) await model.deleteMany({});
  } finally {
    await modules.database.disconnectDatabase();
  }
});

function mysqlTest(name, fn) {
  return test(name, async (context) => {
    assert.ok(
      enabled,
      "MYSQL_TEST_DATABASE_URL or MYSQL_TEST_DB_NAME must target a dedicated database whose name ends in _test or _qa. Configure it privately in .env.qa.local.",
    );
    await fn(context);
  });
}

mysqlTest("local login executes credential verification and issues secure cookies", async () => {
  const response = await modules.loginRoute.POST(new Request("http://localhost/api/local-login", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "integration-test" },
    body: JSON.stringify({ email: "ADMIN@HARRINGTON.LOCAL", password: "ChangeMe123!" }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.account.id, "admin-1");
  const cookies = response.headers.getSetCookie();
  assert.ok(cookies.some((value) => value.startsWith("harrington_access=")));
  assert.ok(cookies.some((value) => value.startsWith("harrington_refresh=")));
  assert.ok(cookies.every((value) => value.includes("HttpOnly")));

  const invalid = await modules.loginRoute.POST(new Request("http://localhost/api/local-login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "admin@harrington.local", password: "wrong-password" }),
  }));
  assert.equal(invalid.status, 401);
});

mysqlTest("native login body marker returns token credentials when a proxy drops the platform header", async () => {
  const response = await modules.loginRoute.POST(new Request("http://localhost/api/local-login", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "integration-native-proxy" },
    body: JSON.stringify({
      email: "admin@harrington.local",
      password: "ChangeMe123!",
      clientPlatform: "native",
    }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.accessToken, "string");
  assert.ok(body.accessToken.length > 0);
  assert.equal(typeof body.refreshToken, "string");
  assert.ok(body.refreshToken.length > 0);
  const nativeCookies = response.headers.getSetCookie();
  assert.ok(nativeCookies.some((value) => value.startsWith("harrington_access=;") && value.includes("Max-Age=0")));
  assert.ok(nativeCookies.some((value) => value.startsWith("harrington_refresh=;") && value.includes("Max-Age=0")));
});

mysqlTest("refresh-token rotation detects reuse and revokes the replacement chain", async () => {
  const login = await modules.loginRoute.POST(new Request("http://localhost/api/local-login", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "integration-refresh" },
    body: JSON.stringify({ email: "admin@harrington.local", password: "ChangeMe123!" }),
  }));
  assert.equal(login.status, 200);
  const originalRefreshCookie = login.headers.getSetCookie().find((value) => value.startsWith("harrington_refresh="));
  assert.ok(originalRefreshCookie);
  const originalRefreshPair = originalRefreshCookie.split(";", 1)[0];

  const rotated = await modules.refreshRoute.POST(new Request("http://localhost/api/auth/refresh", {
    method: "POST",
    headers: { cookie: originalRefreshPair, "user-agent": "integration-refresh" },
  }));
  assert.equal(rotated.status, 200);
  const replacementCookie = rotated.headers.getSetCookie().find((value) => value.startsWith("harrington_refresh="));
  assert.ok(replacementCookie);
  const replacementPair = replacementCookie.split(";", 1)[0];

  const reused = await modules.refreshRoute.POST(new Request("http://localhost/api/auth/refresh", {
    method: "POST",
    headers: { cookie: originalRefreshPair, "user-agent": "integration-refresh" },
  }));
  assert.equal(reused.status, 401);

  const replacementAfterReuse = await modules.refreshRoute.POST(new Request("http://localhost/api/auth/refresh", {
    method: "POST",
    headers: { cookie: replacementPair, "user-agent": "integration-refresh" },
  }));
  assert.equal(replacementAfterReuse.status, 401);
});

mysqlTest("client routes enforce authentication, execute validation, prevent duplicates, and paginate", async () => {
  const unauthorized = await modules.clientRoute.GET(new Request("http://localhost/api/clients?page=1&limit=1"));
  assert.equal(unauthorized.status, 401);

  const token = await modules.tokenModule.createAccessToken({
    id: "admin-1",
    email: "admin@harrington.local",
    role: "SUPER_ADMIN",
    sessionVersion: 0,
  });
  const payload = {
    businessName: "Dhaka Design Studio Limited",
    contactName: "Nadia Sultana",
    email: "nadia@design.example",
    phone: "01812-345678",
    location: "Dhaka",
    address: "Dhanmondi, Dhaka",
    businessType: "Interior Designer",
    clientType: "Potential",
    contactDesignation: "Principal Designer",
    website: "",
    notes: "Behavioral integration client",
    ownerUserId: "sales-1",
  };
  const create = () => modules.clientRoute.POST(new Request("http://localhost/api/clients", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  }));
  const created = await create();
  assert.equal(created.status, 201);
  assert.equal((await created.json()).client.businessName, payload.businessName);
  const duplicate = await create();
  assert.equal(duplicate.status, 409);

  const page = await modules.clientRoute.GET(new Request("http://localhost/api/clients?page=1&limit=1", {
    headers: { authorization: `Bearer ${token}` },
  }));
  assert.equal(page.status, 200);
  const pageBody = await page.json();
  assert.equal(pageBody.clients.length, 1);
  assert.equal(pageBody.pagination.page, 1);
  assert.equal(pageBody.pagination.limit, 1);
  assert.ok(pageBody.pagination.total >= 2);

  await modules.models.User.updateOne({ id: "admin-1" }, { $inc: { sessionVersion: 1 } });
  const staleSession = await modules.clientRoute.GET(new Request("http://localhost/api/clients", {
    headers: { authorization: `Bearer ${token}` },
  }));
  assert.equal(staleSession.status, 401);
  await modules.models.User.updateOne({ id: "admin-1" }, { $set: { sessionVersion: 0 } });
});

mysqlTest("twenty simultaneous catalog distributions commit exactly one allocation", async () => {
  const token = await modules.tokenModule.createAccessToken({
    id: "sales-1",
    email: "sales@harrington.local",
    role: "SALES_USER",
    sessionVersion: 0,
  });

  const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => modules.visitRoute.POST(new Request("http://localhost/api/visits", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      clientId: "client-1",
      userId: "sales-1",
      visitDate: "2026-07-23",
      title: `Catalog handover ${index}`,
      purpose: "Catalog presentation",
      outcome: "Successful",
      products: "Bathware collection",
      notes: "Concurrency verification",
      nextAction: "",
      followUpDate: "",
      location: "Dhaka",
      checkpoint: {
        latitude: 23.8103,
        longitude: 90.4125,
        accuracy: 20,
        capturedAt: new Date().toISOString(),
        positionSource: "gps",
        foreground: true,
      },
      visitedWithCatalog: true,
      catalogAction: "DISTRIBUTED",
      catalogType: "Signature Collection 2026",
      catalogReceiver: "Ayesha Rahman",
      catalogDistributionNote: "Received during QA",
    }),
  }))));

  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 201).length, 1, JSON.stringify(statuses));
  assert.equal(statuses.filter((status) => status === 409).length, 19, JSON.stringify(statuses));
  assert.equal(await modules.models.CatalogAllocation.countDocuments({ clientId: "client-1" }), 1);
  assert.equal(await modules.models.CatalogIssuance.countDocuments({ clientId: "client-1", status: "ACTIVE" }), 1);
  assert.equal(await modules.models.CatalogRequest.countDocuments({ clientId: "client-1", status: "ISSUED" }), 1);
  assert.equal(await modules.models.Visit.countDocuments({ clientId: "client-1", catalogAction: "DISTRIBUTED" }), 1);
});
