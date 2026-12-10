// QA ONLY: N employees sign in, check in, share location and check out
// repeatedly through qa-flaky-proxy.mjs, using the same retry rules as the
// field app (20 s timeout, same idempotency key on retry, confirm the server
// state after an unanswered check-in, checkout kept until confirmed).
// Goal: nobody ends up stuck; no duplicate or lost sessions.
//   node --env-file=.env.local scripts/qa-bad-network.mjs <proxyUrl> <directUrl> [firstUser] [count] [cycles]
import { randomUUID } from "node:crypto";

const PROXY = process.argv[2] || "http://localhost:3300";
const DIRECT = process.argv[3] || "http://localhost:3000";
const FIRST = Number(process.argv[4] || 2);
const COUNT = Number(process.argv[5] || 30);
const CYCLES = Number(process.argv[6] || 3);
const H = { "Content-Type": "application/json", "X-Client-Platform": "native", "X-Harrington-App-Version": "1.4.0", "X-Harrington-Build-Number": "23" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = { attempts: 0, networkErrors: 0, timeouts: 0, recoveredByStateCheck: 0 };
const failures = [];

async function once(base, path, { token, body, timeoutMs = 20_000 } = {}) {
  stats.attempts += 1;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`${base}${path}`, { method: body ? "POST" : "GET", headers: { ...H, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: controller.signal });
    const json = await r.json().catch(() => null);
    return { status: r.status, json };
  } catch (error) {
    if (controller.signal.aborted) stats.timeouts += 1; else stats.networkErrors += 1;
    return { status: 0, error: String(error) };
  } finally { clearTimeout(timer); }
}
// The app retries transient failures (network, 408/5xx) with the same body.
async function withRetry(path, opts, delays = [0, 1_000, 2_500, 5_000]) {
  let last;
  for (const d of delays) {
    if (d) await sleep(d);
    last = await once(PROXY, path, opts);
    if (last.status && ![408, 500, 502, 503, 504].includes(last.status)) return last;
  }
  return last;
}
const point = () => ({ latitude: 23.78 + Math.random() * 0.05, longitude: 90.40 + Math.random() * 0.05, accuracy: 10, capturedAt: new Date().toISOString(), positionSource: "gps" });

async function employee(n) {
  const email = `qa.field.${String(n).padStart(2, "0")}@harrington.local`;
  // Sign in (the user just taps again if it fails; give them 6 taps).
  let session;
  for (let tap = 0; tap < 6 && !session; tap += 1) {
    const r = await withRetry("/api/local-login", { body: { email, password: process.env.QA_FIELD_PASSWORD, clientPlatform: "native" } });
    if (r.status === 200) session = r.json; else await sleep(2_000);
  }
  if (!session) { failures.push(`${email}: could not sign in after 6 taps`); return; }
  const token = session.accessToken;
  const deviceId = randomUUID();
  const base = { deviceId, platform: "android", appVersion: "1.4.0", buildNumber: 23, policyVersion: 2 };
  await withRetry("/api/tracking/consent", { token, body: { action: "CONSENT", ...base, foregroundPermission: true, backgroundPermission: false, locationServicesEnabled: true } });
  const pre = await once(DIRECT, "/api/attendance?limit=1", { token });
  if (pre.json?.today?.checkedIn) await once(DIRECT, "/api/attendance", { token, body: { action: "CHECK_OUT", deviceId, idempotencyKey: randomUUID() } });

  for (let cycle = 0; cycle < CYCLES; cycle += 1) {
    // CHECK IN: same key on every retry; after an unanswered request, ask the
    // server whether it went through (exactly what HomeScreen does).
    const key = randomUUID();
    let checkedIn = null;
    for (let tap = 0; tap < 4 && !checkedIn; tap += 1) {
      const r = await withRetry("/api/attendance", { token, body: { action: "CHECK_IN", deviceId, idempotencyKey: key, location: point() } });
      if (r.status === 200 || r.status === 201) checkedIn = r.json;
      else if (!r.status || r.status >= 500) {
        const s = await withRetry("/api/attendance?limit=1", { token });
        if (s.json?.today?.checkedIn && s.json.today.deviceId === deviceId && s.json.tracking) { checkedIn = { attendance: { id: s.json.today.activeSessionId }, tracking: s.json.tracking }; stats.recoveredByStateCheck += 1; }
      } else { failures.push(`${email}: check-in refused ${r.status} ${JSON.stringify(r.json)}`); break; }
    }
    if (!checkedIn) { failures.push(`${email}: check-in never confirmed (cycle ${cycle})`); continue; }
    // Share location for a while.
    for (let k = 0; k < 4; k += 1) {
      await withRetry("/api/locations/batch", { token, body: { trackingSessionId: checkedIn.tracking.id, deviceId, points: [{ clientPointId: randomUUID(), location: point() }, { clientPointId: randomUUID(), location: point() }] } });
      await sleep(1_000);
    }
    // CHECK OUT: queued with one key and retried until the server confirms.
    const outKey = randomUUID();
    let out = null;
    for (let tries = 0; tries < 10 && !out; tries += 1) {
      const r = await withRetry("/api/attendance", { token, body: { action: "CHECK_OUT", deviceId, idempotencyKey: outKey, attendanceSessionId: checkedIn.attendance.id, location: point(), occurredAt: new Date().toISOString() } });
      if (r.status === 200) out = r.json; else await sleep(3_000);
    }
    if (!out) failures.push(`${email}: checkout never confirmed (cycle ${cycle})`);
  }
  // Ground truth, read directly (not through the bad network).
  const final = await once(DIRECT, "/api/attendance?limit=50", { token });
  const open = (final.json?.attendance || []).filter((r) => r.status === "OPEN").length;
  if (open !== 0) failures.push(`${email}: ${open} session(s) left open after final checkout`);
}

const started = Date.now();
await Promise.all(Array.from({ length: COUNT }, (_, i) => employee(FIRST + i)));
console.log(`\n=== BAD NETWORK (${COUNT} employees x ${CYCLES} check-in/out cycles) ===`);
console.log(`requests ${stats.attempts}, network errors ${stats.networkErrors}, timeouts ${stats.timeouts}, check-ins confirmed via state check after lost response ${stats.recoveredByStateCheck}`);
console.log(failures.length ? failures.slice(0, 20).join("\n") : "every employee signed in, checked in and checked out every cycle");
console.log(`failures: ${failures.length}, duration ${Math.round((Date.now() - started) / 1000)}s`);
process.exit(failures.length ? 1 : 0);
