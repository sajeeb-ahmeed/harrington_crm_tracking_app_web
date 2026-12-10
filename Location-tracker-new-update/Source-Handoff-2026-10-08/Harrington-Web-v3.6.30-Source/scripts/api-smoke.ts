import { assertQaDatabase, sanitizedDatabaseSummary } from "./qa-safety";

const base = (process.env.QA_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const adminEmail = (process.env.QA_EMAIL || process.env.SEED_SUPERADMIN_EMAIL || "").trim().toLowerCase();
const adminPassword = process.env.QA_PASSWORD || process.env.SEED_SUPERADMIN_PASSWORD || "";
const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const today = new Date().toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const futureLeave = new Date(Date.now() + 180 * 86_400_000);
const futureLeaveDate = futureLeave.toISOString().slice(0, 10);
let failures = 0;
let passes = 0;

class CookieJar {
  private values = new Map<string, string>();
  apply(headers: Headers): void {
    const extended = headers as Headers & { getSetCookie?: () => string[] };
    const rows = typeof extended.getSetCookie === "function"
      ? extended.getSetCookie()
      : splitCombinedSetCookie(headers.get("set-cookie") || "");
    for (const row of rows) {
      const first = row.split(";", 1)[0] || "";
      const index = first.indexOf("=");
      if (index < 1) continue;
      const name = first.slice(0, index).trim();
      const value = first.slice(index + 1);
      if (!value) this.values.delete(name);
      else this.values.set(name, value);
    }
  }
  header(): string { return [...this.values.entries()].map(([key, value]) => `${key}=${value}`).join("; "); }
}

type ApiResult<T = Record<string, unknown>> = { response: Response; data: T | null };

function report(ok: boolean, label: string, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` · ${detail}` : ""}`);
  if (ok) passes += 1;
  else failures += 1;
}

async function api<T = Record<string, unknown>>(
  label: string,
  path: string,
  expected: number | number[],
  options: RequestInit & { jar?: CookieJar; json?: unknown } = {},
): Promise<ApiResult<T> | null> {
  const expectedStatuses = Array.isArray(expected) ? expected : [expected];
  const headers = new Headers(options.headers || {});
  const method = String(options.method || "GET").toUpperCase();
  if (options.jar?.header()) headers.set("cookie", options.jar.header());
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && !headers.has("origin")) headers.set("origin", base);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.json);
  }
  try {
    const response = await fetch(`${base}${path}`, { ...options, headers, body, redirect: "manual" });
    options.jar?.apply(response.headers);
    const text = await response.text();
    let data: T | null = null;
    if (text) {
      try { data = JSON.parse(text) as T; }
      catch { data = null; }
    }
    const ok = expectedStatuses.includes(response.status);
    const errorDetail = !ok && data && typeof data === "object" && "error" in data ? String((data as { error?: unknown }).error || "") : "";
    report(ok, label, `${response.status}; expected ${expectedStatuses.join("/")}${errorDetail ? `; ${errorDetail}` : ""}`);
    return { response, data };
  } catch (error) {
    report(false, label, error instanceof Error ? error.message : String(error));
    return null;
  }
}

function value<T>(result: ApiResult<Record<string, unknown>> | null, key: string): T | null {
  const candidate = result?.data?.[key];
  return (candidate ?? null) as T | null;
}

function splitCombinedSetCookie(header: string): string[] {
  if (!header) return [];
  return header.split(/,(?=\s*[^;,=]+=[^;,]*)/g).map((value) => value.trim()).filter(Boolean);
}

async function main(): Promise<void> {
  assertQaDatabase("Authenticated API smoke testing");
  console.log(JSON.stringify({ suite: "Harrington CRM API smoke", base, runId, safety: sanitizedDatabaseSummary() }));
  if (!adminEmail || !adminPassword) throw new Error("QA_EMAIL/QA_PASSWORD or SEED_SUPERADMIN_EMAIL/SEED_SUPERADMIN_PASSWORD must be configured.");

  const health = await api("Health endpoint", "/api/health", 200);
  report(Boolean(health?.data && !("database" in health.data) && !("databaseState" in health.data)), "Health endpoint hides database internals");
  await api("Application shell", "/", [200, 307, 308]);
  await api("Dashboard rejects anonymous access", "/api/dashboard", [401, 403]);
  await api("Employees reject anonymous access", "/api/users?page=1&limit=1", [401, 403]);
  await api("Chat rejects anonymous access", "/api/chat?page=1&limit=1", [401, 403]);

  const unsafeRegistration = new FormData();
  unsafeRegistration.set("name", "QA Unsafe Upload");
  unsafeRegistration.set("employeeId", `QA-UPLOAD-${runId}`);
  unsafeRegistration.set("email", `qa.upload.${runId}@harrington.local`);
  unsafeRegistration.set("phone", `88016${String(Date.now()).slice(-8)}`);
  unsafeRegistration.set("location", "Dhaka");
  unsafeRegistration.set("territory", "QA");
  unsafeRegistration.set("password", `UnsafeQA@${Date.now()}x`);
  unsafeRegistration.set("photo", new File(["<svg onload=alert(1)></svg>"], "attack.svg", { type: "image/svg+xml" }));
  await api("Registration rejects scriptable SVG profile photo", "/api/register", 415, { method: "POST", body: unsafeRegistration });

  const adminJar = new CookieJar();
  const login = await api("Super Admin login", "/api/local-login", 200, {
    method: "POST", jar: adminJar, json: { email: adminEmail, password: adminPassword },
  });
  if (!login?.response.ok) throw new Error("Super Admin login failed; dependent authenticated tests cannot continue.");
  await api("Refresh-token rotation", "/api/auth/refresh", 200, { method: "POST", jar: adminJar, json: {} });
  const adminSession = await api("Super Admin session", "/api/auth/session", 200, { jar: adminJar });
  const adminActor = value<{ id: string; roleKey: string }>(adminSession, "actor");
  report(Boolean(adminActor?.id && adminActor.roleKey === "SUPER_ADMIN"), "Super Admin identity and role", adminActor?.roleKey || "missing actor");

  await api("Dashboard", "/api/dashboard", 200, { jar: adminJar });
  const configResult = await api("Administration configuration", "/api/admin-config", 200, { jar: adminJar });
  const departments = value<Array<{ id: string }>>(configResult, "departments") || [];
  const departmentId = departments[0]?.id || null;

  const qaEmail = `qa.sales.${runId}@harrington.local`;
  const qaPhone = `88017${String(Date.now()).slice(-8)}`;
  const qaEmployeeId = `QA-${String(Date.now()).slice(-8)}`;
  const qaPassword = `GreenQA@${Date.now()}x`;
  const userCreate = await api("Create Sales User", "/api/users", 201, {
    method: "POST", jar: adminJar, json: {
      name: `QA Sales ${runId}`,
      employeeId: qaEmployeeId,
      email: qaEmail,
      phone: qaPhone,
      location: "Dhaka",
      territory: "QA Territory",
      designation: "QA Sales Officer",
      department: "Sales & Marketing",
      departmentId,
      password: qaPassword,
      roleKey: "SALES_USER",
    },
  });
  const qaUser = value<{ id: string }>(userCreate, "user");
  if (!qaUser?.id) throw new Error("QA Sales User creation failed; dependent workflow tests cannot continue.");
  await api("Update Sales User profile", "/api/users", 200, {
    method: "PATCH", jar: adminJar, json: { id: qaUser.id, bio: "Automated QA record", territory: "QA North" },
  });
  await api("Employee list pagination and sorting", "/api/users?page=1&limit=2&sortBy=name&sortDir=asc", 200, { jar: adminJar });

  const salesJar = new CookieJar();
  await api("Sales User login", "/api/local-login", 200, {
    method: "POST", jar: salesJar, json: { email: qaEmail, password: qaPassword },
  });
  const salesSession = await api("Sales User session", "/api/auth/session", 200, { jar: salesJar });
  const salesActor = value<{ id: string; role: string; dataScope: string }>(salesSession, "actor");
  report(Boolean(salesActor?.id === qaUser.id && salesActor.dataScope === "SELF"), "Sales User self data scope", salesActor?.dataScope || "missing actor");
  await api("Sales User cannot access employee administration", "/api/users?page=1&limit=1", 403, { jar: salesJar });

  // The visit domain requires current field evidence. Establish the temporary
  // QA work session before exercising visits, then verify the supported
  // checkpoint endpoint used by the mobile client.
  const attendanceBefore = await api("Read own attendance", "/api/attendance?page=1&limit=2", 200, { jar: salesJar });
  const activeBefore = value<{ id: string }>(attendanceBefore, "active");
  if (activeBefore?.id) {
    await api("Close pre-existing QA attendance", "/api/attendance", 200, {
      method: "POST", jar: salesJar, json: { action: "CHECK_OUT", location: { latitude: 23.7808, longitude: 90.4071, accuracy: 10 } },
    });
  }
  const checkIn = await api("Attendance check-in", "/api/attendance", 201, {
    method: "POST", jar: salesJar, json: { action: "CHECK_IN", enableTracking: true, location: { latitude: 23.7808, longitude: 90.4071, accuracy: 8 }, notes: "Automated QA" },
  });
  const tracking = value<{ id: string }>(checkIn, "tracking");
  if (tracking?.id) {
    await api("Live location checkpoint", "/api/locations/checkpoint", 201, {
      method: "POST",
      jar: salesJar,
      json: {
        source: "HEARTBEAT",
        employeeId: qaUser.id,
        trackingSessionId: tracking.id,
        location: {
          latitude: 23.7812,
          longitude: 90.4076,
          accuracy: 9,
          capturedAt: new Date().toISOString(),
          positionSource: "gps",
          foreground: true,
          reason: "Authenticated API smoke checkpoint",
        },
      },
    });
  } else report(false, "Tracking session created", "missing tracking ID");
  const fieldCheckpoint = () => ({
    latitude: 23.7812,
    longitude: 90.4076,
    accuracy: 9,
    capturedAt: new Date().toISOString(),
    positionSource: "gps" as const,
    foreground: true,
    reason: "Authenticated visit workflow QA",
  });

  const clientIds: string[] = [];
  const visitIds: string[] = [];
  const clientNames = ["Aurora Architecture Partners", "Beacon Property Developers", "Cedar Interior Collective"];
  async function createClient(sequence: number): Promise<string> {
    const result = await api(`Create client ${sequence}`, "/api/clients", 201, {
      method: "POST", jar: salesJar, json: {
        businessName: `[QA ${runId}] ${clientNames[sequence - 1]}`,
        contactName: `QA Contact ${sequence}`,
        contactDesignation: "Director",
        email: `qa.client.${sequence}.${runId}@example.com`,
        phone: `88018${sequence}${String(Date.now()).slice(-7)}`,
        location: "Dhaka",
        address: `${sequence} QA Avenue, Dhaka`,
        businessType: "Architecture & Interior Design",
        clientType: "Potential",
        website: "https://example.com",
        notes: "Automated QA client profile",
      },
    });
    const client = value<{ id: string }>(result, "client");
    if (!client?.id) throw new Error(`Client ${sequence} creation failed.`);
    clientIds.push(client.id);
    return client.id;
  }

  const clientA = await createClient(1);
  await api("Update client profile", "/api/clients", 200, {
    method: "PATCH", jar: salesJar, json: { id: clientA, notes: "Updated by automated CRUD QA", contactDesignation: "Managing Director" },
  });
  await api("Duplicate client protection", "/api/clients", 409, {
    method: "POST", jar: salesJar, json: {
      businessName: `[QA ${runId}] ${clientNames[0]}`, contactName: "Duplicate", email: `duplicate.${runId}@example.com`,
      phone: `88019${String(Date.now()).slice(-8)}`, location: "Dhaka", address: "QA duplicate address",
      businessType: "Developer", clientType: "Potential",
    },
  });

  await api("Visit rejects impossible calendar date", "/api/visits", 400, {
    method: "POST", jar: salesJar, json: {
      clientId: clientA, visitDate: "2026-02-31", title: "Invalid date", purpose: "Date validation",
      outcome: "Completed", products: "None", notes: "Must not be persisted", visitedWithCatalog: false, catalogAction: "NONE",
    },
  });

  const followVisit = await api("Create visit with follow-up and no catalog", "/api/visits", 201, {
    method: "POST", jar: salesJar, json: {
      clientId: clientA,
      visitDate: today,
      title: `QA discovery visit ${runId}`,
      purpose: "Requirements discovery",
      outcome: "Follow-up required",
      products: "Bathware and kitchenware",
      notes: "Automated QA visit without catalog",
      nextAction: "Share specification proposal",
      followUpDate: tomorrow,
      location: "Dhaka",
      checkpoint: fieldCheckpoint(),
      visitedWithCatalog: false,
      catalogAction: "NONE",
    },
  });
  const followVisitRecord = value<{ id: string }>(followVisit, "visit");
  if (followVisitRecord?.id) visitIds.push(followVisitRecord.id);
  await api("Complete follow-up", "/api/follow-ups", 200, {
    method: "PATCH", jar: salesJar, json: { id: followVisitRecord?.id, status: "COMPLETED", note: "QA follow-up completed" },
  });

  const clientB = await createClient(2);
  const presentedVisit = await api("Create catalog-presented visit", "/api/visits", 201, {
    method: "POST", jar: salesJar, json: {
      clientId: clientB, visitDate: today, title: `QA catalog presentation ${runId}`, purpose: "Product presentation",
      outcome: "Positive", products: "Signature Collection", notes: "Catalog presented but not distributed",
      location: "Dhaka", visitedWithCatalog: true, catalogAction: "PRESENTED", catalogType: "Harrington Product Catalog",
      catalogDistributionNote: "Presentation only", checkpoint: fieldCheckpoint(),
    },
  });
  const presentedVisitRecord = value<{ id: string }>(presentedVisit, "visit");
  if (presentedVisitRecord?.id) visitIds.push(presentedVisitRecord.id);

  const clientC = await createClient(3);
  const distributedVisit = await api("Create catalog-distribution visit", "/api/visits", 201, {
    method: "POST", jar: salesJar, json: {
      clientId: clientC, visitDate: today, title: `QA catalog distribution ${runId}`, purpose: "Catalog handover",
      outcome: "Positive", products: "Complete Harrington portfolio", notes: "Verified QA distribution",
      location: "Dhaka", visitedWithCatalog: true, catalogAction: "DISTRIBUTED", catalogType: "Harrington Product Catalog",
      catalogReceiver: "QA Receiver", catalogDistributionNote: "Received during automated QA visit", checkpoint: fieldCheckpoint(),
    },
  });
  const distributedVisitRecord = value<{ id: string; catalogCode?: string }>(distributedVisit, "visit");
  if (distributedVisitRecord?.id) visitIds.push(distributedVisitRecord.id);
  report(Boolean(distributedVisitRecord?.catalogCode), "Catalog code generated from visit", distributedVisitRecord?.catalogCode ? "present" : "missing");
  await api("One Client, One Catalog duplicate protection", "/api/visits", 409, {
    method: "POST", jar: salesJar, json: {
      clientId: clientC, visitDate: today, title: `QA duplicate distribution ${runId}`, purpose: "Duplicate handover test",
      outcome: "Positive", products: "Catalog", notes: "Must be blocked", location: "Dhaka",
      visitedWithCatalog: true, catalogAction: "DISTRIBUTED", catalogType: "Harrington Product Catalog",
      catalogReceiver: "QA Receiver", catalogDistributionNote: "Must not save", checkpoint: fieldCheckpoint(),
    },
  });
  await api("Visit list pagination and sorting", "/api/visits?page=1&limit=2&sortBy=visitDate&sortDir=desc", 200, { jar: salesJar });
  await api("Follow-up list pagination", "/api/follow-ups?page=1&limit=2", 200, { jar: salesJar });
  const catalogList = await api("Catalog list pagination", "/api/catalogs?page=1&limit=100&sortBy=createdAt&sortDir=desc", 200, { jar: salesJar });
  const catalogRows = value<Array<{ id: string; clientId: string }>>(catalogList, "catalogs") || [];
  const distributedCatalogRequestId = catalogRows.find((row) => row.clientId === clientC)?.id || null;
  report(Boolean(distributedCatalogRequestId), "Catalog request linked to distributed client", distributedCatalogRequestId ? "present" : "missing");

  await api("Attendance check-out", "/api/attendance", 200, {
    method: "POST", jar: salesJar, json: { action: "CHECK_OUT", location: { latitude: 23.7814, longitude: 90.4078, accuracy: 9 } },
  });
  await api("Sales User cannot view location history", `/api/locations?mode=history&employeeId=${encodeURIComponent(qaUser.id)}&page=1&limit=10`, 403, { jar: salesJar });

  await api("Task rejects empty assignee list", "/api/tasks", 400, {
    method: "POST", jar: adminJar, json: { title: `QA invalid task ${runId}`, assignedTo: [], priority: "LOW" },
  });

  const taskCreate = await api("Create assigned task", "/api/tasks", 201, {
    method: "POST", jar: adminJar, json: { title: `QA task ${runId}`, description: "Automated task lifecycle", assignedTo: [qaUser.id], priority: "HIGH", dueDate: tomorrow, clientId: clientA, visitId: followVisitRecord?.id },
  });
  const task = value<{ id: string }>(taskCreate, "task");
  await api("Sales User updates assigned task", "/api/tasks", 200, {
    method: "PATCH", jar: salesJar, json: { id: task?.id, status: "DONE", progress: 100, completionNote: "Completed by automated QA" },
  });
  await api("Task list pagination", "/api/tasks?page=1&limit=2", 200, { jar: salesJar });

  await api("Broadcast operational notification", "/api/notifications", 201, {
    method: "POST", jar: adminJar, json: { title: `QA notice ${runId}`, message: "Automated notification workflow", priority: "LOW", audienceRole: "SALES_USER", actionUrl: "/?view=notifications" },
  });
  await api("Sales User reads notifications", "/api/notifications?page=1&limit=5", 200, { jar: salesJar });
  await api("Mark all notifications read", "/api/notifications", 200, { method: "PATCH", jar: salesJar, json: { all: true, read: true } });

  const direct = await api("Create direct conversation", "/api/chat", [200, 201], {
    method: "POST", jar: adminJar, json: { action: "CREATE_DIRECT", targetUserId: qaUser.id },
  });
  const directConversation = value<{ id: string }>(direct, "conversation");
  await api("Send message with GPS snapshot", "/api/chat", 201, {
    method: "POST", jar: salesJar, json: {
      conversationId: directConversation?.id, text: `QA field update ${runId}`,
      location: { latitude: 23.782, longitude: 90.408, accuracy: 12 },
    },
  });
  await api("Read direct messages", `/api/chat?mode=messages&conversationId=${encodeURIComponent(directConversation?.id || "")}&page=1&limit=10`, 200, { jar: adminJar });
  const group = await api("Create group conversation", "/api/chat", 201, {
    method: "POST", jar: adminJar, json: { action: "CREATE_GROUP", name: `QA Operations ${runId}`, memberIds: [qaUser.id] },
  });
  const groupConversation = value<{ id: string }>(group, "conversation");
  await api("Send group message", "/api/chat", 201, {
    method: "POST", jar: adminJar, json: { conversationId: groupConversation?.id, text: "Automated group-chat verification" },
  });

  const leaveCreate = await api("Create leave request", "/api/hr", 201, {
    method: "POST", jar: salesJar, json: { action: "LEAVE_REQUEST", startDate: futureLeaveDate, endDate: futureLeaveDate, type: "CASUAL", reason: `QA leave ${runId}` },
  });
  const leave = value<{ id: string }>(leaveCreate, "leave");
  await api("Review leave request", "/api/hr", 200, {
    method: "PATCH", jar: adminJar, json: { action: "REVIEW_LEAVE", id: leave?.id, status: "APPROVED", reviewNote: "Approved by automated QA" },
  });
  await api("Publish announcement", "/api/hr", 201, {
    method: "POST", jar: adminJar, json: { action: "ANNOUNCEMENT", title: `QA announcement ${runId}`, body: "Automated announcement workflow", audienceRoles: ["SALES_USER"], publish: true },
  });

  await api("Super Admin user detail", `/api/user-details?userId=${encodeURIComponent(qaUser.id)}`, 200, { jar: adminJar });
  await api("Super Admin client detail", `/api/client-details?clientId=${encodeURIComponent(clientC)}`, 200, { jar: adminJar });
  if (distributedCatalogRequestId) {
    await api("Super Admin catalog detail", `/api/catalog-details?requestId=${encodeURIComponent(distributedCatalogRequestId)}`, 200, { jar: adminJar });
  } else report(false, "Super Admin catalog detail", "catalog request ID unavailable");
  const reportResult = await api("Annual reports", `/api/reports?year=${new Date().getFullYear()}`, 200, { jar: adminJar });
  const reportTotals = value<{ visits?: number }>(reportResult, "totals");
  await api("Report export audit", "/api/reports", 200, {
    method: "POST", jar: adminJar, json: { dataset: "QA operational report", recordCount: reportTotals?.visits || 0, year: new Date().getFullYear() },
  });
  await api("Audit-log pagination", "/api/audit-logs?page=1&limit=5", 200, { jar: adminJar });
  const verification = await api("System verification", "/api/system-verification", 200, { jar: adminJar });
  const overall = value<string>(verification, "overall");
  report(
    overall === "PASS" || overall === "WARN",
    "System verification has no integrity failure",
    overall || "missing status",
  );

  if (task?.id) await api("Cancel QA task", `/api/tasks?id=${encodeURIComponent(task.id)}`, 200, { method: "DELETE", jar: adminJar });
  for (const visitId of visitIds.filter((id) => id !== distributedVisitRecord?.id)) {
    await api(`Cancel QA visit ${visitId.slice(0, 8)}`, `/api/visits?id=${encodeURIComponent(visitId)}`, 200, { method: "DELETE", jar: salesJar });
  }
  for (const clientId of clientIds) {
    await api(`Archive QA client ${clientId.slice(0, 8)}`, `/api/clients?id=${encodeURIComponent(clientId)}`, 200, { method: "DELETE", jar: adminJar });
  }
  const resetPassword = `ResetQA@${Date.now()}x`;
  await api("Password reset invalidates active sessions", "/api/users", 200, {
    method: "PATCH", jar: adminJar, json: { id: qaUser.id, password: resetPassword },
  });
  await api("Old Sales User access token is rejected immediately", "/api/auth/session", 401, { jar: salesJar });

  await api("Archive QA Sales User", `/api/users?id=${encodeURIComponent(qaUser.id)}`, 200, { method: "DELETE", jar: adminJar });
  await api("Sales session revoked after archive", "/api/auth/session", [401, 403], { jar: salesJar });
  await api("Super Admin logout", "/api/local-login", 200, { method: "DELETE", jar: adminJar });

  console.log(JSON.stringify({ suite: "Harrington CRM API smoke", runId, passes, failures, result: failures ? "FAIL" : "PASS" }, null, 2));
  if (failures) process.exitCode = 1;
}

main().catch((error) => {
  console.error("FAIL API smoke suite", error instanceof Error ? error.message : error);
  process.exit(1);
});
