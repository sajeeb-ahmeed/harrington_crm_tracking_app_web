import { randomUUID } from "node:crypto";

const base = "https://marketing.harrington.international";
const adminEmail = (process.env.QA_EMAIL || "").trim().toLowerCase();
const adminPassword = process.env.QA_PASSWORD || "";
if (process.env.ALLOW_LIVE_QA !== "confirmed" || !adminEmail || !adminPassword) throw new Error("Authorized live QA configuration is required.");

class CookieJar {
  private values = new Map<string, string>();
  apply(headers: Headers) {
    for (const row of (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() || []) {
      const pair = row.split(";", 1)[0]; const split = pair.indexOf("=");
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
if (!runId) throw new Error("No resumable live QA group was found.");

const sessions: Array<{ userId: string; name: string; employeeId: string; attendanceId: string; trackingId: string; deviceId: string; accessToken: string; jar: CookieJar; latitude: number; longitude: number }> = [];
for (let index = 1; index <= 3; index += 1) {
  const email = `qa.live.${runId.toLowerCase()}.${index}@harrington.local`;
  const user = search.users.find((candidate) => candidate.email.toLowerCase() === email);
  if (!user) throw new Error(`Missing QA user ${index}.`);
  const jar = new CookieJar();
  const clientHeaders = { "X-Client-Platform": "native", "X-Harrington-App-Version": "1.3.1", "X-Harrington-Build-Number": "16" };
  const login = await request<{ accessToken: string }>("/api/local-login", { method: "POST", jar, headers: clientHeaders, json: { email, password: `LiveQA${runId}a${index}` } });
  const nativeHeaders = { ...clientHeaders, Authorization: `Bearer ${login.accessToken}` };
  const attendance = await request<{ active?: { id: string }; tracking?: { id: string } }>("/api/attendance?page=1&limit=5", { jar, headers: nativeHeaders });
  if (!attendance.active || !attendance.tracking) throw new Error(`${user.employeeId} is not checked in.`);
  const raw = await request<{ locations: Array<{ latitude: number; longitude: number }> }>(
    `/api/locations?mode=session-route&employeeId=${encodeURIComponent(user.id)}&attendanceSessionId=${encodeURIComponent(attendance.active.id)}&granularity=raw&page=1&limit=100`,
    { jar: adminJar },
  );
  const last = raw.locations.at(-1);
  if (!last) throw new Error(`${user.employeeId} has no current position.`);
  const deviceId = randomUUID();
  await request("/api/tracking/consent", { method: "POST", jar, headers: nativeHeaders, json: {
    action: "CONSENT", deviceId, platform: "android", appVersion: "1.3.1", buildNumber: 16,
    foregroundPermission: true, backgroundPermission: true, locationServicesEnabled: true, policyVersion: 2,
  } });
  const resumed = await request<{ attendance: { id: string }; tracking: { id: string } }>("/api/attendance", { method: "POST", jar, headers: nativeHeaders, json: {
    action: "CHECK_IN", enableTracking: true, deviceId, idempotencyKey: randomUUID(), notes: "Native device readiness QA",
    location: { latitude: last.latitude, longitude: last.longitude, accuracy: 5, capturedAt: new Date().toISOString(), placeLabel: "Dhaka live QA device signal", positionSource: "gps", foreground: true },
  } });
  sessions.push({ userId: user.id, name: user.name, employeeId: user.employeeId, attendanceId: resumed.attendance.id, trackingId: resumed.tracking.id, deviceId, accessToken: login.accessToken, jar, latitude: last.latitude, longitude: last.longitude });
}

await new Promise((resolve) => setTimeout(resolve, 6_000));
await Promise.all(sessions.map((session, index) => request("/api/locations/batch", {
  method: "POST",
  jar: session.jar,
  headers: { "X-Client-Platform": "native", "X-Harrington-App-Version": "1.3.1", "X-Harrington-Build-Number": "16", Authorization: `Bearer ${session.accessToken}` },
  json: {
    trackingSessionId: session.trackingId,
    deviceId: session.deviceId,
    health: {
      clientReportedAt: new Date().toISOString(), lastCapturedAt: new Date().toISOString(), queueDepth: 0, oldestQueuedAt: null,
      serviceRunning: true, appState: "background", batteryOptimizationExempt: true, backgroundRestricted: false, recoveryPending: false,
      androidApiLevel: 35, lastBootAt: new Date(Date.now() - 3_600_000).toISOString(), lastSequenceNumber: 1,
      batteryLevelPercent: 82 - index * 7, powerSaveMode: false, manufacturer: "Harrington QA", modelName: `Managed QA Device ${index + 1}`, osVersion: "Android 15",
    },
    points: [{ clientPointId: randomUUID(), sequenceNumber: 1, source: "HEARTBEAT", location: {
      latitude: session.latitude + 0.0002, longitude: session.longitude + 0.0002, accuracy: 5, capturedAt: new Date().toISOString(),
      placeLabel: "Dhaka live QA device signal", positionSource: "gps", foreground: false, speedMetersPerSecond: 4.5, headingDegrees: 45, reason: "Authenticated native background delivery QA",
    } }],
  },
})));

const current = await request<{ employees: Array<{ id: string; trackingHealth?: string; attendance?: unknown; lastLocation?: unknown; device?: { serviceRunning?: boolean; backgroundPermission?: boolean; queueDepth?: number }; deviceReliability?: { score?: number } }> }>("/api/locations?mode=current", { jar: adminJar });
const results = sessions.map((session) => {
  const employee = current.employees.find((row) => row.id === session.userId);
  return {
    name: session.name,
    employeeId: session.employeeId,
    checkedIn: Boolean(employee?.attendance),
    currentMapVisible: Boolean(employee?.lastLocation),
    trackingHealth: employee?.trackingHealth || null,
    backgroundPermission: employee?.device?.backgroundPermission === true,
    serviceRunning: employee?.device?.serviceRunning === true,
    queueDepth: employee?.device?.queueDepth ?? null,
    reliabilityScore: employee?.deviceReliability?.score ?? null,
  };
});
console.log(JSON.stringify({ ok: results.every((row) => row.checkedIn && row.currentMapVisible && row.trackingHealth === "live" && row.backgroundPermission && row.serviceRunning && row.queueDepth === 0), verifiedAt: new Date().toISOString(), results }, null, 2));
