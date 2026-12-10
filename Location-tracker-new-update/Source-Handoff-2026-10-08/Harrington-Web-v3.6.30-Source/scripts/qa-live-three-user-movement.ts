const base = (process.env.QA_BASE_URL || "").replace(/\/$/, "");
const adminEmail = (process.env.QA_EMAIL || process.env.SEED_SUPERADMIN_EMAIL || "").trim().toLowerCase();
const adminPassword = process.env.QA_PASSWORD || process.env.SEED_SUPERADMIN_PASSWORD || "";

if (base !== "https://marketing.harrington.international") {
  throw new Error("This live QA script is locked to the Harrington marketing production origin.");
}
if (process.env.ALLOW_LIVE_QA !== "confirmed") {
  throw new Error("Set ALLOW_LIVE_QA=confirmed only after explicit authorization for production QA records.");
}
if (!adminEmail || !adminPassword) throw new Error("QA administrator credentials are not configured.");

class CookieJar {
  private values = new Map<string, string>();
  apply(headers: Headers): void {
    const extended = headers as Headers & { getSetCookie?: () => string[] };
    const rows = typeof extended.getSetCookie === "function"
      ? extended.getSetCookie()
      : (headers.get("set-cookie") || "").split(/,(?=\s*[^;,=]+=[^;,]*)/g);
    for (const row of rows) {
      const first = row.split(";", 1)[0] || "";
      const index = first.indexOf("=");
      if (index < 1) continue;
      const name = first.slice(0, index).trim();
      const value = first.slice(index + 1);
      if (value) this.values.set(name, value);
      else this.values.delete(name);
    }
  }
  header(): string {
    return [...this.values.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
  }
}

async function request<T>(path: string, options: RequestInit & { jar?: CookieJar; json?: unknown } = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  const method = String(options.method || "GET").toUpperCase();
  if (options.jar?.header()) headers.set("cookie", options.jar.header());
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set("origin", base);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.json);
  }
  const response = await fetch(`${base}${path}`, { ...options, headers, body, redirect: "manual" });
  options.jar?.apply(response.headers);
  const text = await response.text();
  const payload = text ? JSON.parse(text) as T & { error?: string } : {} as T & { error?: string };
  if (!response.ok) throw new Error(`${method} ${path} failed (${response.status}): ${payload.error || text}`);
  return payload;
}

const adminJar = new CookieJar();
await request("/api/local-login", { method: "POST", jar: adminJar, json: { email: adminEmail, password: adminPassword } });
const adminConfig = await request<{ departments?: Array<{ id: string; name?: string }> }>("/api/admin-config", { jar: adminJar });
const salesDepartment = adminConfig.departments?.find((row) => /sales/i.test(row.name || "")) || adminConfig.departments?.[0];
const existingSearch = await request<{ users?: Array<{ id: string; name: string; email: string; employeeId: string; createdAt?: string }> }>(
  "/api/users?search=Live%20Map%20QA&page=1&limit=100&sortBy=createdAt&sortDir=desc",
  { jar: adminJar },
);
const resumable = (existingSearch.users || []).find((user) => /^qa\.live\.([a-z0-9]+)\.1@harrington\.local$/i.test(user.email));
const runId = resumable?.email.match(/^qa\.live\.([a-z0-9]+)\.1@harrington\.local$/i)?.[1]?.toUpperCase()
  || Date.now().toString(36).toUpperCase();

const fixtures = [
  { label: "North", latitude: 23.79255, longitude: 90.40778, placeLabel: "Gulshan, Dhaka" },
  { label: "Central", latitude: 23.78602, longitude: 90.40112, placeLabel: "Banani, Dhaka" },
  { label: "South", latitude: 23.76984, longitude: 90.39764, placeLabel: "Tejgaon, Dhaka" },
];

const results: Array<Record<string, unknown>> = [];
for (let userIndex = 0; userIndex < fixtures.length; userIndex += 1) {
  const fixture = fixtures[userIndex];
  const email = `qa.live.${runId.toLowerCase()}.${userIndex + 1}@harrington.local`;
  const password = `LiveQA${runId}a${userIndex + 1}`;
  const employeeId = `QA-LIVE-${runId.slice(-6)}-${userIndex + 1}`;
  const phone = `88019${String(Date.now() + userIndex).slice(-8)}`;
  const priorUser = (existingSearch.users || []).find((user) => user.email.toLowerCase() === email.toLowerCase());
  const created = priorUser
    ? { user: priorUser }
    : await request<{ user: { id: string; name: string } }>("/api/users", {
      method: "POST",
      jar: adminJar,
      json: {
        name: `Live Map QA ${fixture.label}`,
        employeeId,
        email,
        phone,
        location: fixture.placeLabel,
        territory: `QA ${fixture.label}`,
        designation: "QA Field Executive",
        department: salesDepartment?.name || "Sales & Marketing",
        departmentId: salesDepartment?.id || null,
        bio: "Temporary production QA account for live movement verification.",
        password,
        roleKey: "SALES_USER",
      },
    });

  const employeeJar = new CookieJar();
  await request("/api/local-login", { method: "POST", jar: employeeJar, json: { email, password } });
  const attendanceState = await request<{ active?: { id: string; trackingSessionId?: string }; tracking?: { id: string } }>(
    "/api/attendance?page=1&limit=5",
    { jar: employeeJar },
  );
  const checkedIn = attendanceState.active && attendanceState.tracking
    ? { attendance: attendanceState.active, tracking: attendanceState.tracking }
    : await request<{ attendance: { id: string }; tracking: { id: string } }>("/api/attendance", {
      method: "POST",
      jar: employeeJar,
      json: {
        action: "CHECK_IN",
        enableTracking: true,
        notes: "Authorized three-user production live-map QA",
        location: {
          latitude: fixture.latitude,
          longitude: fixture.longitude,
          accuracy: 4,
          capturedAt: new Date().toISOString(),
          placeLabel: fixture.placeLabel,
          positionSource: "gps",
          foreground: true,
        },
      },
    });

  const initialRoute = await request<{ locations?: unknown[] }>(
    `/api/locations?mode=session-route&employeeId=${encodeURIComponent(created.user.id)}&attendanceSessionId=${encodeURIComponent(checkedIn.attendance.id)}&granularity=raw&page=1&limit=100`,
    { jar: adminJar },
  );
  let persistedPoints = initialRoute.locations?.length || 0;
  const neededPoints = Math.max(0, 5 - persistedPoints);
  for (let pointIndex = 1; pointIndex <= neededPoints; pointIndex += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const sequence = persistedPoints + pointIndex;
    const latitude = fixture.latitude + sequence * 0.00042;
    const longitude = fixture.longitude + sequence * 0.00036;
    const checkpoint = await request<{ persisted: boolean }>("/api/locations/checkpoint", {
      method: "POST",
      jar: employeeJar,
      json: {
        source: "HEARTBEAT",
        employeeId: created.user.id,
        trackingSessionId: checkedIn.tracking.id,
        location: {
          latitude,
          longitude,
          accuracy: 4 + pointIndex,
          capturedAt: new Date().toISOString(),
          placeLabel: `${fixture.placeLabel} · QA checkpoint ${sequence}`,
          positionSource: "gps",
          foreground: false,
          speedMetersPerSecond: 1.2,
          headingDegrees: 40,
          reason: "Authorized live movement QA",
        },
      },
    });
    if (checkpoint.persisted) persistedPoints += 1;
  }

  const rawRoute = await request<{ locations?: unknown[]; session?: { id?: string } }>(
    `/api/locations?mode=session-route&employeeId=${encodeURIComponent(created.user.id)}&attendanceSessionId=${encodeURIComponent(checkedIn.attendance.id)}&granularity=raw&page=1&limit=100`,
    { jar: adminJar },
  );
  const mapRoute = await request<{ routePoints?: unknown[]; routePointCount?: number; session?: { id?: string } }>(
    `/api/locations?mode=session-route&employeeId=${encodeURIComponent(created.user.id)}&attendanceSessionId=${encodeURIComponent(checkedIn.attendance.id)}&granularity=hour&page=1&limit=100`,
    { jar: adminJar },
  );
  results.push({
    name: created.user.name,
    employeeId,
    userId: created.user.id,
    attendanceSessionId: checkedIn.attendance.id,
    trackingSessionId: checkedIn.tracking.id,
    persistedPoints,
    rawSessionPoints: rawRoute.locations?.length || 0,
    movementMapPoints: mapRoute.routePointCount ?? mapRoute.routePoints?.length ?? 0,
    checkedIn: true,
  });
}

const current = await request<{ employees?: Array<{ id: string; attendance?: unknown; lastLocation?: unknown }> }>("/api/locations?mode=current", { jar: adminJar });
for (const result of results) {
  const row = current.employees?.find((employee) => employee.id === result.userId);
  result.visibleOnCurrentMap = Boolean(row?.attendance && row?.lastLocation);
}

console.log(JSON.stringify({
  ok: results.every((row) => row.checkedIn && row.visibleOnCurrentMap && Number(row.rawSessionPoints) >= 5 && Number(row.movementMapPoints) >= 5),
  base,
  createdAt: new Date().toISOString(),
  results,
}, null, 2));
export {};

