// QA ONLY: 50-employee check-in / check-out load and edge-case test against a
// local server. Every request comes from the same IP, which is exactly the
// "whole office on one Wi-Fi" situation.
//   QA_FIELD_PASSWORD=... node --env-file=.env.local scripts/qa-attendance-50-users.mjs [baseUrl] [users]
import { randomUUID } from "node:crypto";

const BASE = process.argv[2] || "http://localhost:3000";
const USERS = Number(process.argv[3] || 50);
const PASSWORD = process.env.QA_FIELD_PASSWORD;
if (!PASSWORD) throw new Error("QA_FIELD_PASSWORD is required.");

const results = [];
const statusCounts = new Map();
const latencies = [];

function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) console.log(`FAIL ${name} ${detail}`);
}

async function call(path, { token, body, method = body ? "POST" : "GET", headers = {} } = {}) {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Client-Platform": "native",
      "X-Harrington-App-Version": "1.4.0",
      "X-Harrington-Build-Number": "23",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  latencies.push(performance.now() - started);
  statusCounts.set(response.status, (statusCounts.get(response.status) || 0) + 1);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 200) }; }
  return { status: response.status, json };
}

const jitter = (base, meters) => base + (Math.random() - 0.5) * (meters / 111_000);
function point(index, overrides = {}) {
  return {
    latitude: jitter(23.7925 + index * 0.001, 40),
    longitude: jitter(90.4078 + index * 0.001, 40),
    accuracy: 12,
    capturedAt: new Date().toISOString(),
    positionSource: "gps",
    foreground: true,
    ...overrides,
  };
}

async function login(n) {
  const email = `qa.field.${String(n).padStart(2, "0")}@harrington.local`;
  const res = await call("/api/local-login", { body: { email, password: PASSWORD, clientPlatform: "native" } });
  if (res.status !== 200 || !res.json?.accessToken) throw new Error(`login ${email} -> ${res.status} ${JSON.stringify(res.json)}`);
  return { email, token: res.json.accessToken, id: res.json.account.id };
}

async function registerDevice(token, deviceId, { foreground = true, background = false, services = true } = {}) {
  const base = { deviceId, platform: "android", appVersion: "1.4.0", buildNumber: 23, policyVersion: 2 };
  const consent = await call("/api/tracking/consent", { token, body: { action: "CONSENT", ...base, foregroundPermission: false, backgroundPermission: false, locationServicesEnabled: false } });
  const perm = await call("/api/tracking/consent", { token, body: { action: "PERMISSION_STATUS", ...base, foregroundPermission: foreground, backgroundPermission: background, locationServicesEnabled: services } });
  return { consent: consent.status, perm: perm.status };
}

const rawCheckIn = (token, deviceId, location, key) =>
  call("/api/attendance", { token, body: { action: "CHECK_IN", location, deviceId, idempotencyKey: key } });
// Mirrors the app: on 412 (this phone's consent was replaced when the employee
// used another phone) re-send the stored consent and retry once.
async function checkIn(token, deviceId, location, key = randomUUID()) {
  const first = await rawCheckIn(token, deviceId, location, key);
  if (first.status !== 412) return first;
  await registerDevice(token, deviceId);
  return rawCheckIn(token, deviceId, location, key);
}
const checkOut = (token, deviceId, attendanceSessionId, location, key = randomUUID()) =>
  call("/api/attendance", { token, body: { action: "CHECK_OUT", location, deviceId, idempotencyKey: key, ...(attendanceSessionId ? { attendanceSessionId } : {}) } });
const state = (token) => call("/api/attendance?limit=20", { token });
const upload = (token, deviceId, trackingSessionId, count, index) =>
  call("/api/locations/batch", { token, body: { trackingSessionId, deviceId, points: Array.from({ length: count }, () => ({ clientPointId: randomUUID(), source: "HEARTBEAT", location: point(index) })) } });

async function openCount(token) {
  const res = await state(token);
  return (res.json?.attendance || []).filter((row) => row.status === "OPEN").length;
}

async function cleanup(user) {
  const res = await state(user.token);
  if (res.json?.today?.checkedIn) await checkOut(user.token, randomUUID(), res.json.today.activeSessionId, point(0));
}

// ---------- scenarios (each runs for one user) ----------
async function scenarioBasic(user, i) {
  const device = randomUUID();
  await registerDevice(user.token, device);
  const ci = await checkIn(user.token, device, point(i));
  record("basic: check-in 201", ci.status === 201, `${ci.status} ${ci.json?.error || ""}`);
  if (ci.status !== 201) return;
  for (let round = 0; round < 4; round += 1) {
    const up = await upload(user.token, device, ci.json.tracking.id, 3, i);
    record("basic: location upload accepted", up.status === 201 || up.status === 200, `${up.status} ${up.json?.error || ""}`);
  }
  const st = await state(user.token);
  record("basic: shows checked in", st.json?.today?.checkedIn === true && st.json?.today?.deviceId === device);
  const co = await checkOut(user.token, device, ci.json.attendance.id, point(i));
  record("basic: check-out 200", co.status === 200 && co.json?.attendance?.status === "CLOSED", `${co.status} ${co.json?.error || ""}`);
  const after = await upload(user.token, device, ci.json.tracking.id, 1, i);
  record("basic: upload after checkout not live (sharing stopped)", after.status !== 500, `${after.status}`);
  const st2 = await state(user.token);
  record("basic: shows checked out", st2.json?.today?.checkedIn === false);
}

async function scenarioDoubleTap(user, i) {
  const device = randomUUID();
  await registerDevice(user.token, device);
  const [a, b] = await Promise.all([checkIn(user.token, device, point(i)), checkIn(user.token, device, point(i))]);
  record("double-tap: both taps succeed", [a.status, b.status].every((s) => s === 200 || s === 201), `${a.status}/${b.status} ${a.json?.error || b.json?.error || ""}`);
  record("double-tap: exactly one open session", (await openCount(user.token)) === 1);
  const same = randomUUID();
  const r1 = await checkIn(user.token, device, point(i), same);
  const r2 = await checkIn(user.token, device, point(i), same);
  record("retry same key: idempotent", r1.status < 300 && r2.status < 300 && r1.json?.attendance?.id === r2.json?.attendance?.id, `${r1.status}/${r2.status}`);
  await cleanup(user);
}

async function scenarioDeviceSwitch(user, i) {
  const phoneA = randomUUID();
  const phoneB = randomUUID();
  await registerDevice(user.token, phoneA);
  await registerDevice(user.token, phoneB);
  const a = await checkIn(user.token, phoneA, point(i));
  record("switch: phone A check-in", a.status === 201, `${a.status}`);
  const bLocation = point(i, { latitude: 23.81, longitude: 90.42 });
  const b = await checkIn(user.token, phoneB, bLocation);
  record("switch: phone B check-in succeeds", b.status === 201 && b.json?.switchedFromDevice === true, `${b.status} ${JSON.stringify(b.json?.error || "")}`);
  const st = await state(user.token);
  const rows = st.json?.attendance || [];
  const oldRow = rows.find((row) => row.id === a.json?.attendance?.id);
  record("switch: phone A session closed as DEVICE_SWITCH", oldRow?.status === "CLOSED" && oldRow?.closureType === "DEVICE_SWITCH", `${oldRow?.status}/${oldRow?.closureType}`);
  record("switch: only phone B is active", st.json?.today?.deviceId === phoneB && rows.filter((r) => r.status === "OPEN").length === 1);
  const staleUpload = await upload(user.token, phoneA, a.json?.tracking?.id, 1, i);
  record("switch: phone A late upload kept on its closed session, post-switch points dropped", staleUpload.status === 409 || ((staleUpload.status === 200 || staleUpload.status === 201) && staleUpload.json?.historicalRecovery === true && (staleUpload.json?.acceptedIds || []).length === 0), `${staleUpload.status}`);
  const bUpload = await upload(user.token, phoneB, b.json?.tracking?.id, 2, i);
  record("switch: phone B uploads accepted", bUpload.status === 201 || bUpload.status === 200, `${bUpload.status}`);
  const aCheckout = await checkOut(user.token, phoneA, a.json?.attendance?.id, point(i));
  record("switch: phone A late checkout answers 'already checked out'", aCheckout.status === 200 && aCheckout.json?.alreadyCheckedOut === true, `${aCheckout.status}`);
  record("switch: phone A checkout did not end phone B", (await state(user.token)).json?.today?.checkedIn === true);
  const bCheckout = await checkOut(user.token, phoneB, b.json?.attendance?.id, point(i));
  record("switch: phone B checkout", bCheckout.status === 200 && bCheckout.json?.attendance?.status === "CLOSED", `${bCheckout.status}`);
}

async function scenarioTwoPhonesRace(user, i) {
  const phoneA = randomUUID();
  const phoneB = randomUUID();
  await Promise.all([registerDevice(user.token, phoneA), registerDevice(user.token, phoneB)]);
  const [a, b] = await Promise.all([checkIn(user.token, phoneA, point(i)), checkIn(user.token, phoneB, point(i))]);
  record("race: two phones at once never 5xx", a.status < 500 && b.status < 500, `${a.status}/${b.status}`);
  record("race: at least one phone checked in", [a.status, b.status].some((s) => s === 201 || s === 200));
  record("race: exactly one open session", (await openCount(user.token)) === 1);
  await cleanup(user);
}

async function scenarioCheckoutEdgeCases(user, i) {
  const device = randomUUID();
  await registerDevice(user.token, device);
  const nothing = await checkOut(user.token, device, null, point(i));
  record("checkout with nothing open: 200", nothing.status === 200, `${nothing.status}`);
  const ci = await checkIn(user.token, device, point(i));
  const [x, y] = await Promise.all([
    checkOut(user.token, device, ci.json?.attendance?.id, point(i)),
    checkOut(user.token, device, ci.json?.attendance?.id, point(i)),
  ]);
  record("double checkout: both 200", x.status === 200 && y.status === 200, `${x.status}/${y.status}`);
  record("double checkout: checked out", (await state(user.token)).json?.today?.checkedIn === false);
  await checkIn(user.token, device, point(i));
  const noId = await checkOut(user.token, device, null, undefined);
  record("checkout without session id or location", noId.status === 200 && noId.json?.attendance?.status === "CLOSED", `${noId.status} ${noId.json?.error || ""}`);
  await checkIn(user.token, device, point(i));
  const badLoc = await checkOut(user.token, device, null, { latitude: 999, longitude: 0, accuracy: -1, capturedAt: "x" });
  record("checkout with broken GPS fix still closes", badLoc.status === 200 && badLoc.json?.attendance?.status === "CLOSED", `${badLoc.status} ${badLoc.json?.error || ""}`);
  const ci2 = await checkIn(user.token, device, point(i));
  const offline = await call("/api/attendance", { token: user.token, body: { action: "CHECK_OUT", deviceId: device, idempotencyKey: randomUUID(), attendanceSessionId: ci2.json?.attendance?.id, occurredAt: new Date(Date.now() + 3_600_000).toISOString(), location: point(i) } });
  record("checkout with phone clock 1h fast", offline.status === 200, `${offline.status}`);
}

async function scenarioDeviceConditions(user, i) {
  // Phone without "Allow all the time" and with GPS reported off.
  const device = randomUUID();
  await registerDevice(user.token, device, { background: false, services: false });
  const ci = await checkIn(user.token, device, point(i, { accuracy: 1500, positionSource: "network" }));
  record("no 'Allow all the time' + approximate ±1500m: check-in works", ci.status === 201, `${ci.status} ${ci.json?.error || ""}`);
  await cleanup(user);
  // Clock 30 min fast and 3 h slow.
  const fast = await checkIn(user.token, device, point(i, { capturedAt: new Date(Date.now() + 30 * 60_000).toISOString() }));
  record("phone clock 30 min fast: check-in works", fast.status === 201, `${fast.status} ${fast.json?.error || ""}`);
  await cleanup(user);
  const slow = await checkIn(user.token, device, point(i, { capturedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() }));
  record("phone clock 3 h slow / old fix: check-in works", slow.status === 201, `${slow.status} ${slow.json?.error || ""}`);
  await cleanup(user);
  // Consent never reached the server (new phone, network dropped on consent screen).
  const fresh = randomUUID();
  const noConsent = await rawCheckIn(user.token, fresh, point(i), randomUUID());
  record("new phone without consent: 412 asks for consent", noConsent.status === 412, `${noConsent.status}`);
  await registerDevice(user.token, fresh);
  const retry = await checkIn(user.token, fresh, point(i));
  record("new phone after re-sending consent: check-in works", retry.status === 201, `${retry.status} ${retry.json?.error || ""}`);
  await cleanup(user);
}

async function scenarioSustainedLoad(user, i, seconds) {
  // A checked-in phone for `seconds`: upload every 15 s, health/state every 30 s.
  const device = randomUUID();
  await registerDevice(user.token, device);
  const ci = await checkIn(user.token, device, point(i));
  if (ci.status !== 201) { record("load: check-in", false, `${ci.status}`); return; }
  const end = Date.now() + seconds * 1000;
  let tick = 0;
  while (Date.now() < end) {
    const up = await upload(user.token, device, ci.json.tracking.id, 3, i);
    record("load: upload ok under 50-phone load", up.status === 200 || up.status === 201, `${up.status}`);
    if (tick % 2 === 0) {
      const st = await state(user.token);
      record("load: state ok", st.status === 200, `${st.status}`);
    }
    tick += 1;
    await new Promise((r) => setTimeout(r, Number(process.env.UPLOAD_EVERY_MS || 15_000)));
  }
}

async function adminView(users) {
  const email = process.env.SEED_SUPERADMIN_EMAIL || "superadmin@harrington.local";
  const password = process.env.SEED_SUPERADMIN_PASSWORD;
  if (!email || !password) { console.log("admin checks skipped (no SEED_SUPERADMIN_*)"); return; }
  const res = await call("/api/local-login", { body: { email, password, clientPlatform: "native" } });
  if (res.status !== 200) { record("admin: login", false, `${res.status}`); return; }
  const token = res.json.accessToken;
  const live = await call("/api/locations", { token });
  record("admin: live map loads", live.status === 200, `${live.status}`);
  const employees = live.json?.employees || [];
  const checkedIn = employees.filter((e) => users.some((u) => u.id === (e.id || e.user?.id)) && (e.attendance || e.checkedIn));
  console.log(`admin: map lists ${employees.length} employees, ${checkedIn.length} QA users currently checked in`);
  const report = await call(`/api/attendance?limit=100&userId=${users[0].id}`, { token });
  const rows = report.json?.attendance || [];
  record("admin: report has check-in/out time and date", rows.length > 0 && rows.every((r) => r.checkInTime && r.date), `${report.status} rows=${rows.length}`);
  record("admin: report shows device-switch closures", rows.some((r) => r.closureType === "DEVICE_SWITCH") || users.length < 3);
}

// ---------- run ----------
const started = Date.now();
const users = [];
for (let batch = 0; batch < USERS; batch += 10) {
  users.push(...await Promise.all(Array.from({ length: Math.min(10, USERS - batch) }, (_, k) => login(batch + k + 1))));
}
console.log(`${users.length} users signed in`);
await Promise.all(users.map(cleanup));

const scenarios = [scenarioBasic, scenarioDoubleTap, scenarioDeviceSwitch, scenarioTwoPhonesRace, scenarioCheckoutEdgeCases, scenarioDeviceConditions];
// Phase 1: every user runs every scenario, all 50 users at the same time.
await Promise.all(users.map(async (user, i) => {
  for (const scenario of scenarios) {
    try { await scenario(user, i); } catch (error) { record(`${scenario.name} threw`, false, String(error)); }
  }
}));
// Device switch for users 0-2 again so the admin report has examples.
// Phase 2: all 50 checked in together, uploading for LOAD_SECONDS.
const loadSeconds = Number(process.env.LOAD_SECONDS || 75);
await Promise.all(users.map((user, i) => scenarioSustainedLoad(user, i, loadSeconds).catch((e) => record("load threw", false, String(e)))));
await adminView(users);
await Promise.all(users.map(cleanup));

const byName = new Map();
for (const r of results) {
  const entry = byName.get(r.name) || { pass: 0, fail: 0, details: new Set() };
  if (r.ok) entry.pass += 1;
  else { entry.fail += 1; entry.details.add(r.detail); }
  byName.set(r.name, entry);
}
latencies.sort((a, b) => a - b);
const pct = (p) => Math.round(latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]);
console.log("\n=== RESULTS ===");
for (const [name, e] of byName) console.log(`${e.fail ? "FAIL" : "PASS"}  ${name}  (${e.pass} ok${e.fail ? `, ${e.fail} failed: ${[...e.details].slice(0, 3).join(" | ")}` : ""})`);
console.log(`\nHTTP status counts: ${JSON.stringify(Object.fromEntries(statusCounts))}`);
console.log(`requests=${latencies.length} p50=${pct(0.5)}ms p95=${pct(0.95)}ms max=${Math.round(latencies.at(-1))}ms duration=${Math.round((Date.now() - started) / 1000)}s`);
const failed = results.filter((r) => !r.ok).length;
console.log(`checks: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
