export {};

const base = "https://marketing.harrington.international";
const adminEmail = (process.env.QA_EMAIL || "").trim().toLowerCase();
const adminPassword = process.env.QA_PASSWORD || "";
if (process.env.ALLOW_LIVE_QA !== "confirmed" || !adminEmail || !adminPassword) throw new Error("Authorized live QA configuration is required.");

class CookieJar {
  private values = new Map<string, string>();
  apply(headers: Headers) {
    const rows = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() || [];
    for (const row of rows) {
      const pair = row.split(";", 1)[0];
      const split = pair.indexOf("=");
      if (split > 0) this.values.set(pair.slice(0, split), pair.slice(split + 1));
    }
  }
  header() { return [...this.values].map(([key, value]) => `${key}=${value}`).join("; "); }
}

async function request<T>(path: string, options: RequestInit & { jar?: CookieJar; json?: unknown } = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.jar?.header()) headers.set("cookie", options.jar.header());
  const method = String(options.method || "GET").toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set("origin", base);
  let body = options.body;
  if (options.json !== undefined) { headers.set("content-type", "application/json"); body = JSON.stringify(options.json); }
  const response = await fetch(`${base}${path}`, { ...options, headers, body });
  options.jar?.apply(response.headers);
  const text = await response.text();
  const payload = text ? JSON.parse(text) as T & { error?: string } : {} as T & { error?: string };
  if (!response.ok) throw new Error(`${method} ${path} failed (${response.status}): ${payload.error || text}`);
  return payload;
}

const adminJar = new CookieJar();
await request("/api/local-login", { method: "POST", jar: adminJar, json: { email: adminEmail, password: adminPassword } });
const search = await request<{ users: Array<{ id: string; name: string; email: string; employeeId: string }> }>(
  "/api/users?search=Live%20Map%20QA&page=1&limit=100&sortBy=createdAt&sortDir=desc",
  { jar: adminJar },
);
const first = search.users.find((user) => /^qa\.live\.([a-z0-9]+)\.1@harrington\.local$/i.test(user.email));
const runId = first?.email.match(/^qa\.live\.([a-z0-9]+)\.1@harrington\.local$/i)?.[1]?.toUpperCase();
if (!runId) throw new Error("No resumable three-user live QA group was found.");

const workers = [] as Array<{
  user: { id: string; name: string; email: string; employeeId: string };
  jar: CookieJar;
  attendanceId: string;
  trackingId: string;
  latitude: number;
  longitude: number;
}>;
for (let index = 1; index <= 3; index += 1) {
  const email = `qa.live.${runId.toLowerCase()}.${index}@harrington.local`;
  const user = search.users.find((candidate) => candidate.email.toLowerCase() === email);
  if (!user) throw new Error(`Missing QA user ${index}.`);
  const jar = new CookieJar();
  await request("/api/local-login", { method: "POST", jar, json: { email, password: `LiveQA${runId}a${index}` } });
  const attendance = await request<{ active?: { id: string }; tracking?: { id: string } }>("/api/attendance?page=1&limit=5", { jar });
  if (!attendance.active || !attendance.tracking) throw new Error(`${user.employeeId} is not checked in.`);
  const route = await request<{ locations: Array<{ latitude: number; longitude: number }> }>(
    `/api/locations?mode=session-route&employeeId=${encodeURIComponent(user.id)}&attendanceSessionId=${encodeURIComponent(attendance.active.id)}&granularity=raw&page=1&limit=100`,
    { jar: adminJar },
  );
  const last = route.locations.at(-1);
  if (!last) throw new Error(`${user.employeeId} has no starting checkpoint.`);
  workers.push({ user, jar, attendanceId: attendance.active.id, trackingId: attendance.tracking.id, latitude: last.latitude, longitude: last.longitude });
}

for (let round = 1; round <= 5; round += 1) {
  await new Promise((resolve) => setTimeout(resolve, 6_000));
  await Promise.all(workers.map(async (worker) => {
    worker.latitude += 0.0002;
    worker.longitude += 0.0002;
    const result = await request<{ persisted: boolean }>("/api/locations/checkpoint", {
      method: "POST",
      jar: worker.jar,
      json: {
        source: "HEARTBEAT",
        employeeId: worker.user.id,
        trackingSessionId: worker.trackingId,
        location: {
          latitude: worker.latitude,
          longitude: worker.longitude,
          accuracy: 5,
          capturedAt: new Date().toISOString(),
          placeLabel: `Dhaka live QA route · ${round}`,
          positionSource: "gps",
          foreground: false,
          speedMetersPerSecond: 4.5,
          headingDegrees: 45,
          reason: "Five-second live movement delivery QA",
        },
      },
    });
    if (!result.persisted) throw new Error(`${worker.user.employeeId} round ${round} was not persisted.`);
  }));
}

const current = await request<{ employees: Array<{ id: string; attendance?: unknown; lastLocation?: unknown }> }>("/api/locations?mode=current", { jar: adminJar });
const results = [] as Array<Record<string, unknown>>;
for (const worker of workers) {
  const raw = await request<{ locations: unknown[] }>(
    `/api/locations?mode=session-route&employeeId=${encodeURIComponent(worker.user.id)}&attendanceSessionId=${encodeURIComponent(worker.attendanceId)}&granularity=raw&page=1&limit=100`,
    { jar: adminJar },
  );
  const map = await request<{ routePointCount: number; routePoints: unknown[] }>(
    `/api/locations?mode=session-route&employeeId=${encodeURIComponent(worker.user.id)}&attendanceSessionId=${encodeURIComponent(worker.attendanceId)}&granularity=hour&page=1&limit=100`,
    { jar: adminJar },
  );
  const visible = current.employees.some((employee) => employee.id === worker.user.id && employee.attendance && employee.lastLocation);
  results.push({ name: worker.user.name, employeeId: worker.user.employeeId, checkedIn: true, currentMapVisible: visible, rawSessionPoints: raw.locations.length, validatedMovementPoints: map.routePointCount });
}

console.log(JSON.stringify({
  ok: results.every((row) => row.checkedIn && row.currentMapVisible && Number(row.rawSessionPoints) >= 10 && Number(row.validatedMovementPoints) >= 5),
  sampledEverySeconds: 6,
  verifiedAt: new Date().toISOString(),
  results,
}, null, 2));
