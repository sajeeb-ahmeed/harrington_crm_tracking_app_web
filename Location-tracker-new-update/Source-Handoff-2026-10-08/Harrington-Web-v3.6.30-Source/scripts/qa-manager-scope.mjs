// QA ONLY: a Sales Manager sees live location, routes and attendance of their
// own team only. Creates a manager, two team members and one outsider.
//   node --env-file=.env.local scripts/qa-manager-scope.mjs [baseUrl]
import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";

const BASE = process.argv[2] || "http://localhost:3000";
const RUN = Date.now().toString(36).slice(-5);
const H = { "Content-Type": "application/json", "X-Client-Platform": "native", "X-Harrington-App-Version": "1.4.0", "X-Harrington-Build-Number": "23" };
const call = async (path, { token, body, method } = {}) => {
  const r = await fetch(`${BASE}${path}`, { method: method || (body ? "POST" : "GET"), headers: { ...H, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${String(detail).slice(0, 200)}`}`); };
const login = async (email, password) => (await call("/api/local-login", { body: { email, password, clientPlatform: "native" } })).json;
const admin = await login(process.env.SEED_SUPERADMIN_EMAIL || "superadmin@harrington.local", process.env.SEED_SUPERADMIN_PASSWORD);
const password = `Qa${randomUUID().slice(0, 8)}Mm3`;
const make = async (label, roleKey, managerUserId) => {
  const email = `qa.scope.${label}.${RUN}@harrington.local`;
  const r = await call("/api/users", { token: admin.accessToken, body: { name: `Scope ${label} ${RUN}`, employeeId: `qs-${label}-${RUN}`, email, phone: `017${String(Date.now()).slice(-8)}`, location: "Gulshan", territory: "QA", password, roleKey, ...(managerUserId ? { managerUserId } : {}) } });
  if (r.status !== 201) throw new Error(`create ${label}: ${r.status} ${JSON.stringify(r.json)}`);
  await new Promise((resolve) => setTimeout(resolve, 5));
  return { label, id: r.json.user.id, email };
};
const manager = await make("manager", "SALES_MANAGER");
const team = [await make("teamA", "SALES_USER", manager.id), await make("teamB", "SALES_USER", manager.id)];
const outsider = await make("outsider", "SALES_USER");

const managerSession = await login(manager.email, password);
const received = new Set();
const socket = io(BASE, { path: "/socket.io", transports: ["websocket"], auth: { token: managerSession.accessToken } });
await new Promise((resolve) => { socket.on("connect", resolve); socket.on("connect_error", resolve); });
socket.on("location:update", (u) => received.add(u.employeeId));

const sessions = {};
for (const person of [...team, outsider]) {
  const s = await login(person.email, password);
  const deviceId = randomUUID();
  await call("/api/tracking/consent", { token: s.accessToken, body: { action: "CONSENT", deviceId, platform: "android", appVersion: "1.4.0", buildNumber: 23, policyVersion: 2, foregroundPermission: true, backgroundPermission: false, locationServicesEnabled: true } });
  const ci = await call("/api/attendance", { token: s.accessToken, body: { action: "CHECK_IN", deviceId, idempotencyKey: randomUUID(), location: { latitude: 23.8, longitude: 90.41, accuracy: 9, capturedAt: new Date().toISOString() } } });
  await call("/api/locations/batch", { token: s.accessToken, body: { trackingSessionId: ci.json.tracking.id, deviceId, points: [{ clientPointId: randomUUID(), location: { latitude: 23.801, longitude: 90.411, accuracy: 9, capturedAt: new Date().toISOString() } }] } });
  sessions[person.label] = { token: s.accessToken, deviceId, session: ci.json.attendance.id };
}
await new Promise((resolve) => setTimeout(resolve, 1500));

const map = await call("/api/locations", { token: managerSession.accessToken });
const ids = new Set((map.json?.employees || []).map((e) => e.id || e.user?.id));
check("manager map shows both team members", team.every((t) => ids.has(t.id)), [...ids].join(","));
check("manager map does NOT show the outsider", !ids.has(outsider.id));
check("manager live socket gets team movements", team.every((t) => received.has(t.id)), [...received].join(","));
check("manager live socket gets NO outsider movements", !received.has(outsider.id));
const outsiderRoute = await call(`/api/locations?mode=session-route&employeeId=${outsider.id}&attendanceSessionId=${sessions.outsider.session}`, { token: managerSession.accessToken });
check("manager cannot open the outsider's route", outsiderRoute.status === 403 || outsiderRoute.status === 404, outsiderRoute.status);
const teamRoute = await call(`/api/locations?mode=session-route&employeeId=${team[0].id}&attendanceSessionId=${sessions.teamA.session}`, { token: managerSession.accessToken });
check("manager can open a team member's route", teamRoute.status === 200, teamRoute.status);
const outsiderReport = await call(`/api/attendance?userId=${outsider.id}`, { token: managerSession.accessToken });
check("manager cannot read the outsider's attendance", outsiderReport.status === 403, outsiderReport.status);
const teamReport = await call(`/api/attendance?userId=${team[1].id}`, { token: managerSession.accessToken });
check("manager can read a team member's attendance", teamReport.status === 200 && (teamReport.json?.attendance || []).length > 0, teamReport.status);

for (const s of Object.values(sessions)) await call("/api/attendance", { token: s.token, body: { action: "CHECK_OUT", deviceId: s.deviceId, idempotencyKey: randomUUID() } });
socket.disconnect();
const failed = results.filter((ok) => !ok).length;
console.log(`checks: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
