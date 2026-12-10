// QA ONLY: user lifecycle through the real APIs, as the admin panel and the
// field app use them: create employees (odd inputs included), sign in with
// messy input, check in/out, lockout and admin reset, deactivate while
// checked in, reactivate, self-registration + approval, concurrent creation.
//   node --env-file=.env.local scripts/qa-user-lifecycle.mjs [baseUrl] [count]
import { randomUUID } from "node:crypto";

const BASE = process.argv[2] || "http://localhost:3000";
const COUNT = Number(process.argv[3] || 20);
const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); if (!ok) console.log(`FAIL ${name} ${String(detail).slice(0, 220)}`); };
const H = { "Content-Type": "application/json", "X-Client-Platform": "native", "X-Harrington-App-Version": "1.4.0", "X-Harrington-Build-Number": "23" };
async function call(path, { token, body, method, headers = {}, form } = {}) {
  const r = await fetch(`${BASE}${path}`, { method: method || (body || form ? "POST" : "GET"), headers: form ? { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } : { ...H, ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const login = (email, password) => call("/api/local-login", { body: { email, password, clientPlatform: "native" } });
const point = () => ({ latitude: 23.78 + Math.random() * 0.05, longitude: 90.40 + Math.random() * 0.05, accuracy: 12, capturedAt: new Date().toISOString(), positionSource: "gps" });

async function checkInFlow(token, label) {
  const deviceId = randomUUID();
  const base = { deviceId, platform: "android", appVersion: "1.4.0", buildNumber: 23, policyVersion: 2 };
  const consent = await call("/api/tracking/consent", { token, body: { action: "CONSENT", ...base, foregroundPermission: false, backgroundPermission: false, locationServicesEnabled: false } });
  check(`${label}: consent recorded`, consent.status === 200 || consent.status === 201, `${consent.status} ${JSON.stringify(consent.json)}`);
  const ci = await call("/api/attendance", { token, body: { action: "CHECK_IN", deviceId, idempotencyKey: randomUUID(), location: point() } });
  check(`${label}: check-in`, ci.status === 201, `${ci.status} ${JSON.stringify(ci.json)}`);
  if (ci.status !== 201) return null;
  const up = await call("/api/locations/batch", { token, body: { trackingSessionId: ci.json.tracking.id, deviceId, points: [{ clientPointId: randomUUID(), location: point() }] } });
  check(`${label}: location upload`, up.status === 201 || up.status === 200, up.status);
  return { deviceId, session: ci.json.attendance.id };
}

const admin = (await login(process.env.SEED_SUPERADMIN_EMAIL || "superadmin@harrington.local", process.env.SEED_SUPERADMIN_PASSWORD)).json;
if (!admin?.accessToken) throw new Error("admin login failed");
const A = admin.accessToken;
const password = `Qa${randomUUID().slice(0, 8)}Zz9`;
const phoneFormats = (n) => [`+8801${n}`, `01${n}`, `8801${n}`, `01${n.slice(0, 3)}-${n.slice(3)}`, ` 01${n} `];

// 1. Create employees concurrently with messy-but-valid input.
const created = await Promise.all(Array.from({ length: COUNT }, async (_, i) => {
  const digits = `9${String(Date.now() % 1000).padStart(3, "0")}${String(i).padStart(5, "0")}`.slice(0, 9);
  const email = i % 3 === 0 ? `  QA.Life.${RUN}.${i}@Harrington.Local ` : `qa.life.${RUN.toLowerCase()}.${i}@harrington.local`;
  const name = i % 4 === 0 ? `কর্মী ${i} (QA)` : i % 4 === 1 ? `O'Brien-Rahman ${i}` : `QA Life ${i}`;
  const r = await call("/api/users", { token: A, body: { name, employeeId: `ql-${RUN}-${i}`, email, phone: phoneFormats(digits)[i % 5], location: "Gulshan", territory: "QA", password, roleKey: "SALES_USER", designation: "Field Executive" } });
  return { i, email, name, digits, status: r.status, json: r.json };
}));
for (const c of created) check("create: admin creates employee (Bangla/apostrophe names, any phone format, messy email)", c.status === 201, `${c.status} ${JSON.stringify(c.json)}`);
const users = created.filter((c) => c.status === 201);

// 2. Duplicates are rejected with a clear 409, never a crash.
if (users[0]) {
  const u = users[0];
  const dupEmail = await call("/api/users", { token: A, body: { name: "Dup", employeeId: `qd-${RUN}-1`, email: u.email.trim().toUpperCase(), phone: `0177${String(Date.now()).slice(-7)}`, location: "X", territory: "X", password } });
  check("create: duplicate email (other case) -> 409", dupEmail.status === 409, `${dupEmail.status} ${JSON.stringify(dupEmail.json)}`);
  const dupPhone = await call("/api/users", { token: A, body: { name: "Dup", employeeId: `qd-${RUN}-2`, email: `dup.${RUN}@harrington.local`, phone: `+8801${u.digits}`, location: "X", territory: "X", password } });
  check("create: duplicate phone (other format) -> 409", dupPhone.status === 409, `${dupPhone.status} ${JSON.stringify(dupPhone.json)}`);
  const dupId = await call("/api/users", { token: A, body: { name: "Dup", employeeId: `QL-${RUN}-0`.toLowerCase(), email: `dup2.${RUN}@harrington.local`, phone: `0166${String(Date.now()).slice(-7)}`, location: "X", territory: "X", password } });
  check("create: duplicate employee ID (other case) -> 409", dupId.status === 409, `${dupId.status} ${JSON.stringify(dupId.json)}`);
  const weak = await call("/api/users", { token: A, body: { name: "Weak", employeeId: `qw-${RUN}`, email: `weak.${RUN}@harrington.local`, phone: `0155${String(Date.now()).slice(-7)}`, location: "X", territory: "X", password: "short" } });
  check("create: weak password -> 400 with message", weak.status === 400 && /12 characters/.test(weak.json?.error || ""), `${weak.status}`);
}

// 3. Every new employee can sign in immediately (messy email input) and check in.
await Promise.all(users.map(async (u) => {
  const messy = u.i % 2 ? `  ${u.email.trim().toUpperCase()}  ` : u.email;
  const r = await login(messy, password);
  check("login: new employee signs in (any case/spaces)", r.status === 200 && r.json?.accessToken, `${r.status} ${JSON.stringify(r.json)}`);
  if (r.status !== 200) return;
  u.token = r.json.accessToken; u.id = r.json.account.id;
  u.flow = await checkInFlow(u.token, "new employee");
}));

// 4. Wrong password: 4 misses then the right one works; 5 misses lock; admin reset unlocks.
if (users[1]) {
  const u = users[1];
  for (let k = 0; k < 4; k += 1) await login(u.email, "WrongPassword123");
  const ok = await login(u.email, password);
  check("login: right password after 4 wrong tries works", ok.status === 200, ok.status);
  for (let k = 0; k < 5; k += 1) await login(u.email, "WrongPassword123");
  const locked = await login(u.email, password);
  check("login: 5 wrong tries pause sign-in with a clear message", locked.status === 429 && /paused/i.test(locked.json?.error || ""), `${locked.status} ${JSON.stringify(locked.json)}`);
  const newPassword = `Qa${randomUUID().slice(0, 8)}Yy7`;
  const reset = await call("/api/users", { token: A, method: "PATCH", body: { id: u.id, password: newPassword } });
  check("admin: reset password", reset.status === 200, `${reset.status} ${JSON.stringify(reset.json)}`);
  const after = await login(u.email, newPassword);
  check("login: admin reset unlocks immediately", after.status === 200, `${after.status} ${JSON.stringify(after.json)}`);
  if (after.status === 200) {
    const s = await call("/api/attendance?limit=1", { token: after.json.accessToken });
    check("after reset: still checked in (session kept)", s.json?.today?.checkedIn === true, JSON.stringify(s.json?.today));
    u.token = after.json.accessToken;
  }
}

// 5. Deactivate while checked in: blocked immediately, session closed, map shows checked out.
if (users[2]?.flow) {
  const u = users[2];
  const off = await call("/api/users", { token: A, method: "PATCH", body: { id: u.id, status: "INACTIVE" } });
  check("admin: deactivate checked-in employee", off.status === 200, `${off.status} ${JSON.stringify(off.json)}`);
  const blocked = await call("/api/attendance?limit=1", { token: u.token });
  check("deactivated: old token refused", blocked.status === 401 || blocked.status === 403, blocked.status);
  const relogin = await login(u.email, password);
  check("deactivated: sign-in refused with clear message", relogin.status === 403 && /inactive/i.test(relogin.json?.error || ""), `${relogin.status} ${JSON.stringify(relogin.json)}`);
  const map = await call("/api/locations", { token: A });
  const row = (map.json?.employees || []).find((e) => (e.id || e.user?.id) === u.id);
  check("deactivated: not shown as checked in on the live map", !row || !row.attendance, JSON.stringify(row?.attendance || null).slice(0, 120));
  const report = await call(`/api/attendance?userId=${u.id}&limit=5`, { token: A });
  const s = (report.json?.attendance || []).find((x) => x.id === u.flow.session);
  check("deactivated: open session closed in reports", s?.status === "CLOSED" && Boolean(s.checkOutTime), JSON.stringify(s ? { status: s.status, out: s.checkOutTime } : null));
  const on = await call("/api/users", { token: A, method: "PATCH", body: { id: u.id, status: "ACTIVE" } });
  const back = await login(u.email, password);
  check("reactivated: signs in again", on.status === 200 && back.status === 200, `${on.status}/${back.status}`);
  if (back.status === 200) await checkInFlow(back.json.accessToken, "reactivated");
}

// 6. Self-registration -> pending (clear message) -> admin approves -> signs in and checks in.
{
  const form = new FormData();
  const email = `qa.reg.${RUN.toLowerCase()}@harrington.local`;
  for (const [k, v] of Object.entries({ name: "QA Registrant", employeeId: `qr-${RUN}`, email, phone: `0133${String(Date.now()).slice(-7)}`, location: "Banani", territory: "QA", password })) form.set(k, v);
  const reg = await call("/api/register", { form });
  check("register: self-registration accepted", reg.status === 201 || reg.status === 200, `${reg.status} ${JSON.stringify(reg.json)}`);
  const pending = await login(email, password);
  check("register: pending account gets a clear 'awaiting approval' message", pending.status === 403 && /approval/i.test(pending.json?.error || ""), `${pending.status} ${JSON.stringify(pending.json)}`);
  const list = await call(`/api/users?search=${encodeURIComponent(email)}&limit=5`, { token: A });
  const regUser = (list.json?.users || []).find((x) => x.email === email);
  if (regUser) {
    const approve = await call("/api/users", { token: A, method: "PATCH", body: { id: regUser.id, status: "ACTIVE" } });
    const ok = await login(email, password);
    check("register: approved account signs in", approve.status === 200 && ok.status === 200, `${approve.status}/${ok.status}`);
    if (ok.status === 200) await checkInFlow(ok.json.accessToken, "approved registrant");
  } else check("register: admin can find the pending account", false, JSON.stringify(list.json).slice(0, 200));
}

// 7. Each employee's live location is attributed to that employee only.
const map = await call("/api/locations", { token: A });
const rows = new Map((map.json?.employees || []).map((e) => [e.id || e.user?.id, e]));
for (const u of users.filter((x) => x.flow && x.i !== 2)) {
  const row = rows.get(u.id);
  check("live map: each checked-in employee appears with their own location", Boolean(row?.attendance && row?.lastLocation), JSON.stringify(row ? { attendance: Boolean(row.attendance), last: row.lastLocation?.capturedAt } : null));
}
for (const u of users) if (u.token && u.flow) await call("/api/attendance", { token: u.token, body: { action: "CHECK_OUT", deviceId: u.flow.deviceId, idempotencyKey: randomUUID() } });

const byName = new Map();
for (const r of results) { const e = byName.get(r.name) || { pass: 0, fail: 0, d: [] }; if (r.ok) e.pass += 1; else { e.fail += 1; if (e.d.length < 2) e.d.push(String(r.detail).slice(0, 200)); } byName.set(r.name, e); }
console.log("\n=== USER LIFECYCLE ===");
for (const [n, e] of byName) console.log(`${e.fail ? "FAIL" : "PASS"}  ${n} (${e.pass} ok${e.fail ? `, ${e.fail} failed: ${e.d.join(" | ")}` : ""})`);
const failed = results.filter((r) => !r.ok).length;
console.log(`checks: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
