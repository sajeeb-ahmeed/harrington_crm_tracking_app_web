// QA ONLY: proves the admin sees every movement live. N employees check in
// and walk (a 5-second sample, uploaded every 15 seconds like the app) while
// an administrator is connected to the realtime socket. Measures how fast
// each movement reaches the admin, whether any movement is missed, and
// whether the stored route (admin history) contains every movement.
//   QA_FIELD_PASSWORD=... node --env-file=.env.local scripts/qa-live-movement.mjs [baseUrl] [firstUser] [count] [seconds]
import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";

const BASE = process.argv[2] || "http://localhost:3000";
const FIRST = Number(process.argv[3] || 52);
const COUNT = Number(process.argv[4] || 10);
const SECONDS = Number(process.argv[5] || 120);
const H = { "Content-Type": "application/json", "X-Client-Platform": "native", "X-Harrington-App-Version": "1.5.0", "X-Harrington-Build-Number": "24" };
const call = async (path, { token, body } = {}) => {
  const r = await fetch(`${BASE}${path}`, { method: body ? "POST" : "GET", headers: { ...H, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const login = async (email, password) => (await call("/api/local-login", { body: { email, password, clientPlatform: "native" } })).json;

const admin = await login(process.env.SEED_SUPERADMIN_EMAIL || "superadmin@harrington.local", process.env.SEED_SUPERADMIN_PASSWORD);
const received = new Map(); // employeeId -> [{ capturedAt, at }]
const socket = io(BASE, { path: "/socket.io", transports: ["websocket"], auth: { token: admin.accessToken } });
await new Promise((resolve, reject) => { socket.on("connect", resolve); socket.on("connect_error", reject); });
socket.on("location:update", (u) => {
  const list = received.get(u.employeeId) || [];
  for (const p of (u.points?.length ? u.points : u.latest ? [u.latest] : [])) list.push({ capturedAt: new Date(p.capturedAt).getTime(), at: Date.now(), lat: p.latitude, lng: p.longitude });
  received.set(u.employeeId, list);
});

const employees = [];
for (let n = FIRST; n < FIRST + COUNT; n += 1) {
  const s = await login(`qa.field.${String(n).padStart(2, "0")}@harrington.local`, process.env.QA_FIELD_PASSWORD);
  const deviceId = randomUUID();
  const base = { deviceId, platform: "android", appVersion: "1.5.0", buildNumber: 24, policyVersion: 2, foregroundPermission: true, backgroundPermission: false, locationServicesEnabled: true };
  await call("/api/tracking/consent", { token: s.accessToken, body: { action: "CONSENT", ...base } });
  const st = await call("/api/attendance?limit=1", { token: s.accessToken });
  if (st.json?.today?.checkedIn) await call("/api/attendance", { token: s.accessToken, body: { action: "CHECK_OUT", deviceId, idempotencyKey: randomUUID() } });
  const lat = 23.75 + n * 0.002; const lng = 90.39;
  const ci = await call("/api/attendance", { token: s.accessToken, body: { action: "CHECK_IN", deviceId, idempotencyKey: randomUUID(), location: { latitude: lat, longitude: lng, accuracy: 8, capturedAt: new Date().toISOString(), positionSource: "gps" } } });
  if (ci.status !== 201) throw new Error(`check-in ${n}: ${ci.status} ${JSON.stringify(ci.json)}`);
  employees.push({ n, id: s.account.id, token: s.accessToken, deviceId, tracking: ci.json.tracking.id, session: ci.json.attendance.id, lat, lng, sent: [], queue: [] });
}
// A field employee's own socket must never receive other employees' movements.
const observer = employees[0];
const leaked = [];
const observerSocket = io(BASE, { path: "/socket.io", transports: ["websocket"], auth: { token: observer.token } });
await new Promise((resolve) => { observerSocket.on("connect", resolve); observerSocket.on("connect_error", resolve); });
observerSocket.on("location:update", (u) => { if (u.employeeId !== observer.id) leaked.push(u.employeeId); });
console.log(`${employees.length} employees checked in; admin socket connected; walking for ${SECONDS}s`);

// Walk ~40 m every 5 s (well above the 25 m movement threshold); upload every 15 s.
const end = Date.now() + SECONDS * 1000;
let tick = 0;
while (Date.now() < end) {
  for (const e of employees) {
    e.lat += 0.00036; // ~40 m north
    const p = { latitude: e.lat, longitude: e.lng, accuracy: 6, capturedAt: new Date().toISOString(), positionSource: "gps", foreground: false, speedMetersPerSecond: 8 };
    e.queue.push(p); e.sent.push(new Date(p.capturedAt).getTime());
    (e.coords ||= new Set()).add(`${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`);
  }
  tick += 1;
  if (tick % 3 === 0) {
    await Promise.all(employees.map(async (e) => {
      const points = e.queue.splice(0).map((location) => ({ clientPointId: randomUUID(), source: "HEARTBEAT", location }));
      const r = await call("/api/locations/batch", { token: e.token, body: { trackingSessionId: e.tracking, deviceId: e.deviceId, points } });
      if (r.status !== 201 && r.status !== 200) console.log(`upload ${e.n} -> ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
    }));
  }
  await new Promise((r) => setTimeout(r, 5_000));
}
await Promise.all(employees.map(async (e) => {
  if (!e.queue.length) return;
  const points = e.queue.splice(0).map((location) => ({ clientPointId: randomUUID(), source: "HEARTBEAT", location }));
  await call("/api/locations/batch", { token: e.token, body: { trackingSessionId: e.tracking, deviceId: e.deviceId, points } });
}));
await new Promise((r) => setTimeout(r, 2_000));

let totalSent = 0; let totalLive = 0; let totalStored = 0; let mixups = 0; const delays = [];
for (const e of employees) {
  const live = received.get(e.id) || [];
  const liveTimes = new Set(live.map((x) => x.capturedAt));
  const missedLive = e.sent.filter((t) => !liveTimes.has(t)).length;
  for (const x of live) delays.push(x.at - x.capturedAt);
  const foreign = live.filter((x) => x.lat != null && !e.coords.has(`${Number(x.lat).toFixed(6)},${Number(x.lng).toFixed(6)}`) && Math.abs(x.lat - 23.75 - e.n * 0.002) > 0.0005).length;
  if (foreign) console.log(`employee ${e.n}: ${foreign} live point(s) that belong to someone else`);
  mixups += foreign;
  const route = await call(`/api/locations?mode=session-route&employeeId=${e.id}&attendanceSessionId=${e.session}`, { token: admin.accessToken });
  const stored = (route.json?.locations || []).filter((p) => p.source === "HEARTBEAT" || p.source === "MANUAL_PING");
  const storedTimes = new Set(stored.map((p) => new Date(p.capturedAt).getTime()));
  const missedStored = e.sent.filter((t) => !storedTimes.has(t)).length;
  totalSent += e.sent.length; totalLive += e.sent.length - missedLive; totalStored += e.sent.length - missedStored;
  console.log(`employee ${e.n}: moved ${e.sent.length}x, admin live saw ${e.sent.length - missedLive}, stored route has ${e.sent.length - missedStored} (route status ${route.status})`);
  await call("/api/attendance", { token: e.token, body: { action: "CHECK_OUT", deviceId: e.deviceId, idempotencyKey: randomUUID(), attendanceSessionId: e.session } });
}
delays.sort((a, b) => a - b);
const pct = (q) => (delays.length ? Math.round(delays[Math.min(delays.length - 1, Math.floor(delays.length * q))] / 1000) : NaN);
console.log(`\nmovements sent=${totalSent} admin-live=${totalLive} stored-route=${totalStored}`);
console.log(`capture->admin delay: median ${pct(0.5)}s, p95 ${pct(0.95)}s, max ${pct(1)}s (includes the app's 15 s batching)`);
console.log(`per-employee accuracy: ${mixups} point(s) attributed to the wrong employee; field employee's own socket received ${leaked.length} event(s) about other employees`);
socket.disconnect(); observerSocket.disconnect();
process.exit(totalLive === totalSent && totalStored === totalSent && !mixups && !leaked.length ? 0 : 1);
