import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { escalationPush } from "../lib/domain/tracking-incidents.ts";
import { locationOffMinutes, locationOffStart, mustCheckOut } from "../lib/domain/location-off.ts";
import { isNewerPosition } from "../app/crm/enterprise/location-workspace-model.ts";
import { DeviceHealthSnapshot } from "../lib/schemas.ts";

const now = new Date("2026-12-20T06:00:00.000Z");
const ago = (minutes) => new Date(now.getTime() - minutes * 60_000);
const phone = (changes = {}) => ({ locationServicesEnabled: false, foregroundPermission: true, locationOffExpired: true, lastHealthAt: ago(1), ...changes });

test("an employee is checked out only after the phone's five reminders have run out", () => {
  assert.equal(mustCheckOut({ since: ago(25), device: phone(), now }), true);
  assert.equal(mustCheckOut({ since: ago(25), device: phone({ locationServicesEnabled: true, foregroundPermission: false }), now }), true);
  assert.equal(mustCheckOut({ since: ago(20), device: phone({ locationOffExpired: false }), now }), false);
  // Phones before 1.5.5 cannot count reminders, however long Location is off.
  assert.equal(mustCheckOut({ since: ago(300), device: phone({ locationOffExpired: undefined }), now }), false);
});

test("nobody is checked out with Location on, or because the internet is off", () => {
  assert.equal(mustCheckOut({ since: ago(25), device: phone({ locationServicesEnabled: true }), now }), false);
  assert.equal(mustCheckOut({ since: null, device: phone({ locationServicesEnabled: true, lastHealthAt: ago(240) }), now }), false);
  // Location was off when the phone lost its connection; it may be on again by now.
  assert.equal(mustCheckOut({ since: ago(60), device: phone({ lastHealthAt: ago(40) }), now }), false);
  assert.equal(mustCheckOut({ since: ago(60), device: phone({ lastHealthAt: null }), now }), false);
  assert.equal(mustCheckOut({ since: ago(60), device: null, now }), false);
});

test("the phone's start time is used, but never before check-in or in the future", () => {
  const checkIn = ago(60);
  assert.equal(locationOffStart(ago(7).toISOString(), checkIn, now).getTime(), ago(7).getTime());
  assert.equal(locationOffStart(ago(600).toISOString(), checkIn, now).getTime(), checkIn.getTime());
  assert.equal(locationOffStart(new Date(now.getTime() + 60_000).toISOString(), checkIn, now).getTime(), now.getTime());
  assert.equal(locationOffStart(null, checkIn, now).getTime(), now.getTime());
});

test("off time adds up across interruptions and stops at check-out", () => {
  const base = { checkInTime: ago(60), checkOutTime: null, locationOffSeconds: 180 };
  assert.equal(locationOffMinutes({ ...base, locationOffSince: null }, now), 3);
  assert.equal(locationOffMinutes({ ...base, locationOffSince: ago(10) }, now), 13);
  assert.equal(locationOffMinutes({ ...base, locationOffSince: ago(10), checkOutTime: ago(8) }, now), 5);
  assert.equal(locationOffMinutes({ checkInTime: ago(60), checkOutTime: null }, now), 0);
});

test("health reports from 1.5.5 and from older phones are both accepted", () => {
  const old = { clientReportedAt: now.toISOString(), queueDepth: 0, appState: "background" };
  assert.ok(DeviceHealthSnapshot.safeParse(old).success);
  assert.ok(DeviceHealthSnapshot.safeParse({ ...old, foregroundPermission: true, backgroundPermission: false, locationServicesEnabled: false, locationOffSince: ago(3).toISOString(), locationOffReminders: 1, locationOffExpired: false, notificationsEnabled: false }).success);
});

test("an old position sent again never makes a phone look live", () => {
  const point = { capturedAt: ago(3).toISOString() };
  assert.equal(isNewerPosition(point, point), false);
  assert.equal(isNewerPosition({ capturedAt: ago(4).toISOString() }, point), false);
  assert.equal(isNewerPosition({ capturedAt: ago(1).toISOString() }, point), true);
  assert.equal(isNewerPosition(point, null), true);
});

test("a phone without internet never notifies the employee or causes a pop-up", async () => {
  const located = { locationServicesEnabled: true, foregroundPermission: true };
  for (const type of ["SYNC_INTERRUPTION", "SERVICE_STOPPED", "BACKGROUND_RESTRICTED", "DEVICE_HEALTH_ATTENTION", "PERMISSION_REVOKED"]) assert.equal(escalationPush({ type, evidence: located }, "Arif"), false);
  assert.equal(escalationPush({ type: "SYNC_INTERRUPTION", evidence: { locationServicesEnabled: false } }, "Arif"), false);
  assert.match(escalationPush({ type: "PERMISSION_REVOKED", evidence: { ...located, locationServicesEnabled: false } }, "Arif").body, /^Arif .*Location has been off/);
  const watchdog = await readFile(new URL("../lib/domain/tracking-watchdog.ts", import.meta.url), "utf8");
  assert.match(watchdog, /entityType: "TRACKING_SYNC_INTERRUPTION_ADMIN",\s+entityId: incidentId,\s+push: false/);
  // The employee gets no notice at all, not even a silent one in the app.
  assert.doesNotMatch(watchdog, /createNotification|userId: attendance\.employeeId/);
});
