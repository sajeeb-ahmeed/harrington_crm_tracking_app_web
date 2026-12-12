// QA ONLY: adversarial / chaos test for check-in and check-out with 50 users.
// Every user runs many unusual programs in a random (seeded) order: rapid
// cycles, concurrent flapping, bursts, three-phone rotation, replayed keys,
// cross-user attacks, malformed payloads, clock tricks, duplicate uploads,
// token games and request floods. Any 5xx, any broken expectation and any
// inconsistent state is reported. Afterwards run qa-attendance-invariants.ts.
//   QA_FIELD_PASSWORD=... node --env-file=.env.local scripts/qa-attendance-chaos.mjs [baseUrl] [users] [rounds] [seed]
import { randomUUID } from "node:crypto";

const BASE = process.argv[2] || "http://localhost:3000";
const USERS = Number(process.argv[3] || 50);
const OFFSET = Number(process.env.QA_USER_OFFSET || 0);
const ROUNDS = Number(process.argv[4] || 3);
let seed = Number(process.argv[5] || 20261209);
const PASSWORD = process.env.QA_FIELD_PASSWORD;
if (!PASSWORD) throw new Error("QA_FIELD_PASSWORD is required.");

const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const shuffle = (items) => items.map((item) => [rand(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = new Map();
const serverErrors = [];
const statusCounts = new Map();
let requests = 0;
function check(name, ok, detail = "") {
  const entry = checks.get(name) || { pass: 0, fail: 0, samples: [] };
  if (ok) entry.pass += 1;
  else { entry.fail += 1; if (entry.samples.length < 4) entry.samples.push(String(detail).slice(0, 220)); }
  checks.set(name, entry);
}

async function call(path, { token, body, raw, method, headers = {} } = {}) {
  requests += 1;
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: method || (body !== undefined || raw !== undefined ? "POST" : "GET"),
      headers: {
        "Content-Type": "application/json",
        "X-Client-Platform": "native",
        "X-Harrington-App-Version": "1.5.0",
        "X-Harrington-Build-Number": "24",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    serverErrors.push({ path, status: "NETWORK", detail: String(error) });
    return { status: 0, json: null };
  }
  statusCounts.set(response.status, (statusCounts.get(response.status) || 0) + 1);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 200) }; }
  if (response.status >= 500) serverErrors.push({ path, status: response.status, detail: JSON.stringify(json).slice(0, 300), body: typeof body === "object" ? JSON.stringify(body).slice(0, 200) : String(raw ?? "").slice(0, 100) });
  return { status: response.status, json };
}

const point = (overrides = {}) => ({ latitude: 23.79 + rand() * 0.05, longitude: 90.40 + rand() * 0.05, accuracy: 5 + rand() * 40, capturedAt: new Date().toISOString(), positionSource: "gps", foreground: true, ...overrides });
const ok2xx = (r) => r.status >= 200 && r.status < 300;

async function login(n) {
  const email = `qa.field.${String(n).padStart(2, "0")}@harrington.local`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const r = await call("/api/local-login", { body: { email, password: PASSWORD, clientPlatform: "native" } });
    if (r.status === 200) return { n, email, id: r.json.account.id, token: r.json.accessToken, refresh: r.json.refreshToken, devices: [] };
    await sleep(500);
  }
  throw new Error(`login failed for ${email}`);
}

async function newDevice(user) {
  const deviceId = randomUUID();
  const base = { deviceId, platform: "android", appVersion: "1.5.0", buildNumber: 24, policyVersion: 2 };
  await call("/api/tracking/consent", { token: user.token, body: { action: "CONSENT", ...base, foregroundPermission: false, backgroundPermission: false, locationServicesEnabled: false } });
  await call("/api/tracking/consent", { token: user.token, body: { action: "PERMISSION_STATUS", ...base, foregroundPermission: true, backgroundPermission: rand() > 0.5, locationServicesEnabled: true } });
  user.devices.push(deviceId);
  return deviceId;
}

// Same as the app: on 412 re-send consent once.
async function checkIn(user, deviceId, { key = randomUUID(), location = point() } = {}) {
  let r = await call("/api/attendance", { token: user.token, body: { action: "CHECK_IN", deviceId, idempotencyKey: key, location } });
  if (r.status === 412) {
    const base = { deviceId, platform: "android", appVersion: "1.5.0", buildNumber: 24, policyVersion: 2 };
    await call("/api/tracking/consent", { token: user.token, body: { action: "CONSENT", ...base, foregroundPermission: true, backgroundPermission: false, locationServicesEnabled: true } });
    r = await call("/api/attendance", { token: user.token, body: { action: "CHECK_IN", deviceId, idempotencyKey: key, location } });
  }
  return r;
}
const checkOut = (user, deviceId, sessionId, extra = {}) => call("/api/attendance", { token: user.token, body: { action: "CHECK_OUT", deviceId, idempotencyKey: randomUUID(), ...(sessionId ? { attendanceSessionId: sessionId } : {}), location: point(), occurredAt: new Date().toISOString(), ...extra } });
const upload = (user, deviceId, trackingSessionId, count = 3, pointOverrides = {}) => call("/api/locations/batch", { token: user.token, body: { trackingSessionId, deviceId, points: Array.from({ length: count }, () => ({ clientPointId: randomUUID(), source: "HEARTBEAT", location: point(pointOverrides) })) } });
const state = (user) => call("/api/attendance?limit=50", { token: user.token });

// The single source of truth for "is this user checked in?" must agree with
// the rows, and there must never be two open sessions.
async function consistent(user, label) {
  const s = await state(user);
  if (s.status !== 200) { check(`${label}: state readable`, false, s.status); return null; }
  const open = (s.json.attendance || []).filter((row) => row.status === "OPEN");
  check("invariant: at most one open session", open.length <= 1, `${user.email} ${label} open=${open.length}`);
  check("invariant: checkedIn flag matches rows", Boolean(s.json.today.checkedIn) === (open.length === 1), `${user.email} ${label} flag=${s.json.today.checkedIn} open=${open.length}`);
  if (open.length === 1) check("invariant: open session has active tracking", Boolean(s.json.tracking?.id), `${user.email} ${label}`);
  for (const row of s.json.attendance || []) {
    if (row.status === "CLOSED") check("invariant: checkout >= checkin", new Date(row.checkOutTime) >= new Date(row.checkInTime), `${user.email} ${row.id}`);
  }
  return s.json;
}

async function forceCheckedOut(user) {
  const s = await state(user);
  if (s.json?.today?.checkedIn) await checkOut(user, user.devices[0] || randomUUID(), s.json.today.activeSessionId);
}

// ---------------- programs ----------------
const programs = {
  async rapidCycles(user) {
    const device = user.devices[0];
    const cycles = 3 + Math.floor(rand() * 3);
    let previousOut = 0;
    for (let c = 0; c < cycles; c += 1) {
      const ci = await checkIn(user, device);
      check("cycles: check-in succeeds every time", ci.status === 201 || ci.status === 200, `${ci.status} ${ci.json?.error || ""}`);
      if (!ok2xx(ci)) continue;
      const inAt = new Date(ci.json.attendance.checkInTime).getTime();
      check("cycles: new check-in not before previous checkout", inAt >= previousOut, `in=${new Date(inAt).toISOString()} prevOut=${new Date(previousOut).toISOString()}`);
      const up = await upload(user, device, ci.json.tracking?.id, 2);
      check("cycles: upload accepted", ok2xx(up), up.status);
      const co = await checkOut(user, device, ci.json.attendance.id);
      check("cycles: checkout succeeds every time", co.status === 200 && co.json?.attendance?.status === "CLOSED", `${co.status} ${co.json?.error || ""}`);
      previousOut = co.json?.attendance?.checkOutTime ? new Date(co.json.attendance.checkOutTime).getTime() : previousOut;
    }
    await consistent(user, "rapidCycles");
  },

  async concurrentFlapping(user) {
    const device = user.devices[0];
    const ci = await checkIn(user, device);
    const sid = ci.json?.attendance?.id;
    // Check-out and check-in fired at the same time, several times.
    const ops = shuffle([
      () => checkOut(user, device, sid), () => checkIn(user, device), () => checkOut(user, device, null),
      () => checkIn(user, device), () => state(user), () => checkOut(user, device, sid),
    ]);
    const results = await Promise.all(ops.map((op) => op()));
    check("flapping: no request crashes", results.every((r) => r.status > 0 && r.status < 500), results.map((r) => r.status).join(","));
    await consistent(user, "flapping");
    await forceCheckedOut(user);
    await consistent(user, "flapping-after");
  },

  async burst(user) {
    const device = user.devices[0];
    const results = await Promise.all(Array.from({ length: 12 }, () => checkIn(user, device)));
    const statuses = results.map((r) => r.status);
    check("burst: 12 parallel check-ins all succeed (no error shown to user)", statuses.every((s) => s === 200 || s === 201), statuses.join(","));
    const ids = new Set(results.filter(ok2xx).map((r) => r.json.attendance.id));
    check("burst: all taps land on one session", ids.size === 1, `sessions=${ids.size}`);
    await consistent(user, "burst");
    const outs = await Promise.all(Array.from({ length: 8 }, () => checkOut(user, device, null)));
    check("burst: 8 parallel checkouts all 200", outs.every((r) => r.status === 200), outs.map((r) => r.status).join(","));
    await consistent(user, "burst-after");
  },

  async threePhones(user) {
    while (user.devices.length < 3) await newDevice(user);
    const [a, b, c] = user.devices;
    let current = null;
    for (const device of [a, b, c, a, c, b]) {
      const ci = await checkIn(user, device);
      check("phones: check-in on any phone succeeds", ok2xx(ci), `${ci.status} ${ci.json?.error || ""}`);
      if (!ok2xx(ci)) continue;
      if (current && current.device !== device) {
        check("phones: response says other phone was checked out", ci.json.switchedFromDevice === true, JSON.stringify(ci.json).slice(0, 120));
        // The old phone's late upload is stored against its own closed session
        // (no gap in the route), but a point stamped after the switch is dropped
        // and the response tells the old phone its session ended.
        const stale = await upload(user, current.device, current.tracking, 1);
        check("phones: previous phone's late upload goes to its closed session", stale.status === 409 || (ok2xx(stale) && stale.json?.historicalRecovery === true), `${stale.status} ${JSON.stringify(stale.json).slice(0, 120)}`);
        if (ok2xx(stale)) check("phones: previous phone's post-switch point not added to route", (stale.json?.acceptedIds || []).length === 0, JSON.stringify(stale.json?.rejectedPoints).slice(0, 120));
      }
      const live = await upload(user, device, ci.json.tracking?.id, 2);
      check("phones: active phone's upload accepted", ok2xx(live), live.status);
      current = { device, tracking: ci.json.tracking?.id, session: ci.json.attendance.id };
      const s = await consistent(user, "threePhones");
      check("phones: server shows the latest phone", s?.today?.deviceId === device, `${s?.today?.deviceId} vs ${device}`);
    }
    // An old phone checking out a session that was already switched away.
    const oldOut = await checkOut(user, a, null, { attendanceSessionId: undefined });
    check("phones: checkout without id from an old phone still succeeds", oldOut.status === 200, oldOut.status);
    await consistent(user, "threePhones-end");
  },

  async replayKeys(user) {
    const device = user.devices[0];
    const inKey = randomUUID();
    const first = await checkIn(user, device, { key: inKey });
    const outKey = randomUUID();
    const out = await call("/api/attendance", { token: user.token, body: { action: "CHECK_OUT", deviceId: device, idempotencyKey: outKey, attendanceSessionId: first.json?.attendance?.id, location: point() } });
    // The app retries an old check-in after the employee already checked out.
    const replay = await checkIn(user, device, { key: inKey });
    check("replay: old check-in key after checkout gives a clear answer (not a DB error, not a silent re-check-in)", replay.status === 409 && replay.json?.alreadyCheckedOut === true, `${replay.status} ${replay.json?.error || ""}`);
    const second = await checkIn(user, device);
    // A delayed retry of the earlier checkout must not close the new session.
    const lateOut = await call("/api/attendance", { token: user.token, body: { action: "CHECK_OUT", deviceId: device, idempotencyKey: outKey, attendanceSessionId: first.json?.attendance?.id, location: point() } });
    check("replay: old checkout key is idempotent", lateOut.status === 200 && lateOut.json?.attendance?.id === out.json?.attendance?.id, lateOut.status);
    const s = await consistent(user, "replay");
    check("replay: new session survives the old checkout retry", s?.today?.checkedIn === true && (!ok2xx(second) || s.today.activeSessionId === second.json.attendance.id), String(JSON.stringify(s?.today)).slice(0, 160));
    await forceCheckedOut(user);
  },

  async crossUser(user, users) {
    const victim = users[(users.indexOf(user) + 1) % users.length];
    const s = await state(victim);
    const victimSession = s.json?.today?.activeSessionId;
    const victimTracking = s.json?.tracking?.id;
    const device = user.devices[0];
    if (victimSession) {
      const steal = await checkOut(user, device, victimSession);
      check("security: cannot check out another employee", steal.status < 500 && steal.json?.attendance?.employeeId !== victim.id, JSON.stringify(steal.json).slice(0, 160));
    }
    const mine = await checkIn(user, device);
    if (victimTracking) {
      const inject = await upload(user, device, victimTracking, 1);
      check("security: cannot upload into another employee's tracking", inject.status !== 201 || inject.json?.trackingSessionId !== victimTracking, `${inject.status} ${JSON.stringify(inject.json).slice(0, 120)}`);
    }
    const read = await call(`/api/attendance?userId=${victim.id}`, { token: user.token });
    check("security: field user cannot read another employee's attendance", read.status === 403 || read.status === 401, read.status);
    if (ok2xx(mine)) await checkOut(user, device, mine.json.attendance.id);
  },

  async malformed(user) {
    const t = user.token;
    const device = user.devices[0];
    const cases = [
      ["invalid JSON", { raw: "{not json" }],
      ["empty body", { raw: "" }],
      ["array body", { body: [] }],
      ["null body", { raw: "null" }],
      ["unknown action", { body: { action: "DANCE", deviceId: device } }],
      ["lowercase action", { body: { action: "check_in", deviceId: device, idempotencyKey: randomUUID(), location: point() } }],
      ["no location", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID() } }],
      ["location string", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: "here" } }],
      ["lat 999", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: point({ latitude: 999 }) } }],
      ["lat NaN string", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: point({ latitude: "abc" }) } }],
      ["accuracy negative", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: point({ accuracy: -5 }) } }],
      ["capturedAt garbage", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: point({ capturedAt: "yesterday" }) } }],
      ["capturedAt 2099", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: point({ capturedAt: "2099-01-01T00:00:00Z" }) } }],
      ["capturedAt 1970", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: point({ capturedAt: "1970-01-01T00:00:00Z" }) } }],
      ["deviceId object", { body: { action: "CHECK_IN", deviceId: { x: 1 }, idempotencyKey: randomUUID(), location: point() } }],
      ["idempotencyKey 5KB", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: "k".repeat(5000), location: point() } }],
      ["notes 200KB", { body: { action: "CHECK_IN", deviceId: device, idempotencyKey: randomUUID(), location: point(), notes: "n".repeat(200_000) } }],
      ["checkout occurredAt garbage", { body: { action: "CHECK_OUT", deviceId: device, idempotencyKey: randomUUID(), occurredAt: "soon" } }],
      ["checkout occurredAt 1970", { body: { action: "CHECK_OUT", deviceId: device, idempotencyKey: randomUUID(), occurredAt: "1970-01-01T00:00:00Z" } }],
      ["checkout session id object", { body: { action: "CHECK_OUT", deviceId: device, idempotencyKey: randomUUID(), attendanceSessionId: { $ne: null } } }],
      ["checkout session id SQL", { body: { action: "CHECK_OUT", deviceId: device, idempotencyKey: randomUUID(), attendanceSessionId: "' OR 1=1 --" } }],
    ];
    for (const [name, request] of cases) {
      const r = await call("/api/attendance", { token: t, ...request });
      check(`malformed: ${name} -> no server error`, r.status > 0 && r.status < 500, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
      if (name === "capturedAt 2099" && ok2xx(r)) check("malformed: future GPS time not used as check-in time", new Date(r.json.attendance.checkInTime).getFullYear() < 2099, r.json.attendance.checkInTime);
      if (name === "capturedAt 1970" && ok2xx(r)) check("malformed: 1970 GPS time not used as check-in time", new Date(r.json.attendance.checkInTime).getFullYear() > 2000, r.json.attendance.checkInTime);
      if (ok2xx(r) && r.json?.attendance?.status === "OPEN") await checkOut(user, device, r.json.attendance.id);
    }
    const batchCases = [
      ["batch invalid JSON", { raw: "[[[" }],
      ["batch no points", { body: { trackingSessionId: null, deviceId: device, points: [] } }],
      ["batch 301 points", { body: { trackingSessionId: null, deviceId: device, points: Array.from({ length: 301 }, () => ({ clientPointId: randomUUID(), location: point() })) } }],
      ["batch bad uuid", { body: { trackingSessionId: null, deviceId: device, points: [{ clientPointId: "x", location: point() }] } }],
      ["batch extra field", { body: { trackingSessionId: null, deviceId: device, points: [{ clientPointId: randomUUID(), location: point(), evil: true }] } }],
      ["batch unknown tracking id", { body: { trackingSessionId: randomUUID(), deviceId: device, points: [{ clientPointId: randomUUID(), location: point() }] } }],
    ];
    for (const [name, request] of batchCases) {
      const r = await call("/api/locations/batch", { token: t, ...request });
      check(`malformed: ${name} -> no server error`, r.status > 0 && r.status < 500, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    }
    await consistent(user, "malformed");
  },

  async uploads(user) {
    const device = user.devices[0];
    const ci = await checkIn(user, device);
    if (!ok2xx(ci)) { check("uploads: check-in", false, ci.status); return; }
    const tracking = ci.json.tracking.id;
    const pid = randomUUID();
    const body = { trackingSessionId: tracking, deviceId: device, points: [{ clientPointId: pid, location: point() }] };
    const [x, y] = await Promise.all([call("/api/locations/batch", { token: user.token, body }), call("/api/locations/batch", { token: user.token, body })]);
    check("uploads: same batch sent twice at once handled", x.status < 500 && y.status < 500, `${x.status}/${y.status}`);
    const dupInside = await call("/api/locations/batch", { token: user.token, body: { trackingSessionId: tracking, deviceId: device, points: [{ clientPointId: pid, location: point() }, { clientPointId: pid, location: point() }] } });
    check("uploads: duplicate point ids in one batch handled", dupInside.status < 500, dupInside.status);
    const big = await upload(user, device, tracking, 300);
    check("uploads: 300-point batch accepted", ok2xx(big), big.status);
    const future = await upload(user, device, tracking, 1, { capturedAt: new Date(Date.now() + 3_600_000).toISOString() });
    check("uploads: future-dated point does not crash", future.status < 500, future.status);
    const ancient = await upload(user, device, tracking, 1, { capturedAt: "2001-01-01T00:00:00Z" });
    check("uploads: ancient point does not crash", ancient.status < 500, ancient.status);
    const mocked = await upload(user, device, tracking, 1, { isMocked: true });
    check("uploads: mocked point handled", mocked.status < 500, mocked.status);
    await checkOut(user, device, ci.json.attendance.id);
    const late = await upload(user, device, tracking, 2);
    check("uploads: queued points after checkout handled (no crash)", late.status < 500, late.status);
    await consistent(user, "uploads");
  },

  async tokenGames(user) {
    const bad = await call("/api/attendance", { token: "garbage.token.value", body: { action: "CHECK_IN" } });
    check("tokens: garbage token -> 401", bad.status === 401, bad.status);
    const none = await call("/api/attendance", { body: { action: "CHECK_IN" } });
    check("tokens: no token -> 401", none.status === 401, none.status);
    // The app fires refresh from several places at once (resume, timer, request).
    const results = await Promise.all(Array.from({ length: 5 }, () => call("/api/auth/refresh", { body: { refreshToken: user.refresh } })));
    check("tokens: parallel refresh never 5xx", results.every((r) => r.status < 500), results.map((r) => r.status).join(","));
    const winner = results.find((r) => r.status === 200 && r.json?.refreshToken);
    check("tokens: at least one parallel refresh succeeds", Boolean(winner), results.map((r) => r.status).join(","));
    if (winner) {
      user.token = winner.json.accessToken;
      user.refresh = winner.json.refreshToken;
      const next = await call("/api/auth/refresh", { body: { refreshToken: user.refresh } });
      check("tokens: session still renews after parallel refresh", next.status === 200, `${next.status} ${next.json?.error || ""}`);
      if (next.status === 200) { user.token = next.json.accessToken; user.refresh = next.json.refreshToken; }
    }
    if (!winner || !user.token) Object.assign(user, { ...(await login(user.n)), devices: user.devices });
    // Sign out while checked in, sign in again, check out.
    const device = user.devices[0];
    const ci = await checkIn(user, device);
    await call("/api/local-login", { method: "DELETE", token: user.token, body: { refreshToken: user.refresh } });
    Object.assign(user, { ...(await login(user.n)), devices: user.devices });
    const s = await state(user);
    check("tokens: still checked in after sign-out/sign-in", !ok2xx(ci) || s.json?.today?.checkedIn === true, String(JSON.stringify(s.json?.today)).slice(0, 120));
    const again = await checkIn(user, device);
    check("tokens: check-in again after re-login resumes", ok2xx(again) && (!ok2xx(ci) || again.json.attendance.id === ci.json.attendance.id), `${again.status} ${again.json?.attendance?.id} vs ${ci.json?.attendance?.id}`);
    await forceCheckedOut(user);
    await consistent(user, "tokens");
  },

  async clockTricks(user) {
    const device = user.devices[0];
    const ci = await checkIn(user, device, { location: point({ capturedAt: new Date(Date.now() - 90_000).toISOString() }) });
    const sid = ci.json?.attendance?.id;
    // Checkout claims it happened before check-in.
    const early = await checkOut(user, device, sid, { occurredAt: new Date(Date.now() - 3_600_000).toISOString() });
    check("clock: checkout 'before check-in' still closes with sane time", early.status === 200 && new Date(early.json.attendance.checkOutTime) >= new Date(early.json.attendance.checkInTime), JSON.stringify(early.json?.attendance ?? early.json).slice(0, 160));
    const ci2 = await checkIn(user, device);
    check("clock: next check-in after weird checkout", ok2xx(ci2), ci2.status);
    const farFuture = await checkOut(user, device, ci2.json?.attendance?.id, { occurredAt: "2099-01-01T00:00:00Z" });
    check("clock: checkout in 2099 recorded as now", farFuture.status === 200 && new Date(farFuture.json.attendance.checkOutTime).getFullYear() < 2099, JSON.stringify(farFuture.json?.attendance?.checkOutTime));
    await consistent(user, "clock");
  },

  async reportCheck(user) {
    const s = await state(user);
    const today = s.json?.today;
    if (!today) return;
    const sumRows = (today.sessions || []).reduce((sum, row) => sum + Math.max(0, row.workingSeconds), 0);
    check("report: today's working seconds equals sum of sessions", Math.abs(sumRows - today.workingSeconds) <= 2, `${sumRows} vs ${today.workingSeconds}`);
    check("report: working time is plausible (< 24h)", today.workingSeconds < 86_400, today.workingSeconds);
  },
};

// ---------------- run ----------------
const started = Date.now();
const users = [];
for (let b = 0; b < USERS; b += 10) users.push(...await Promise.all(Array.from({ length: Math.min(10, USERS - b) }, (_, k) => login(b + k + 1 + OFFSET))));
await Promise.all(users.map(async (user) => { await newDevice(user); await forceCheckedOut(user); }));
console.log(`${users.length} users ready, ${ROUNDS} rounds`);

for (let round = 1; round <= ROUNDS; round += 1) {
  await Promise.all(users.map(async (user) => {
    for (const name of shuffle(Object.keys(programs))) {
      try { await programs[name](user, users); }
      catch (error) { check(`program ${name} completed`, false, `${user.email}: ${error?.stack || error}`); }
    }
  }));
  console.log(`round ${round} done (${requests} requests, ${serverErrors.length} server errors)`);
}

// Flood: five users hammer the API while five others check in normally.
const flooders = users.slice(0, 5);
const normal = users.slice(-5);
const [floodResults, normalResults] = await Promise.all([
  // 360 requests per user, 20 in flight at a time (a phone cannot open more).
  Promise.all(flooders.map(async (user) => {
    const out = [];
    for (let i = 0; i < 18; i += 1) out.push(...await Promise.all(Array.from({ length: 20 }, () => state(user))));
    return out;
  })),
  (async () => { await sleep(1500); return Promise.all(normal.map(async (user) => { const r = await checkIn(user, user.devices[0]); if (ok2xx(r)) await checkOut(user, user.devices[0], r.json.attendance.id); return r; })); })(),
]);
const floodStatuses = floodResults.flat().map((r) => r.status);
check("flood: flooding user is rate-limited (429), not crashing", floodStatuses.every((s) => s === 200 || s === 429) && floodStatuses.includes(429), JSON.stringify(Object.fromEntries(floodStatuses.reduce((m, s) => m.set(s, (m.get(s) || 0) + 1), new Map()))));
check("flood: other employees unaffected by a flooding colleague on the same network", normalResults.every(ok2xx), normalResults.map((r) => r.status).join(","));
await sleep(61_000); // let the flooders' minute window reset
for (const user of users) await forceCheckedOut(user);
for (const user of users) await programs.reportCheck(user);

console.log("\n=== CHAOS RESULTS ===");
const sorted = [...checks.entries()].sort((a, b) => b[1].fail - a[1].fail);
for (const [name, e] of sorted) console.log(`${e.fail ? "FAIL" : "PASS"}  ${name}  (${e.pass} ok${e.fail ? `, ${e.fail} failed; e.g. ${e.samples.join(" || ")}` : ""})`);
console.log(`\nserver errors (5xx/network): ${serverErrors.length}`);
const errorGroups = new Map();
for (const e of serverErrors) { const k = `${e.status} ${e.path.split("?")[0]} ${e.detail.slice(0, 120)}`; errorGroups.set(k, (errorGroups.get(k) || 0) + 1); }
for (const [k, count] of errorGroups) console.log(`  x${count} ${k}`);
console.log(`HTTP status counts: ${JSON.stringify(Object.fromEntries(statusCounts))}`);
const failed = [...checks.values()].reduce((s, e) => s + e.fail, 0);
const passed = [...checks.values()].reduce((s, e) => s + e.pass, 0);
console.log(`requests=${requests} checks passed=${passed} failed=${failed} duration=${Math.round((Date.now() - started) / 1000)}s`);
process.exit(failed || serverErrors.length ? 1 : 0);
