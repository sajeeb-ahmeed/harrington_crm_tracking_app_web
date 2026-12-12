import assert from "node:assert/strict";
import test from "node:test";
import { assessDeviceSync, assessLocationQuality } from "../lib/domain/tracking-telemetry.ts";
import { detectDwellSegments } from "../lib/domain/dwell-detection.ts";
import { assessDeviceReliability } from "../lib/domain/device-reliability.ts";
import { clusterExpansionZoom, clusterMapPoints, routeMarkerIndexes, routeSegmentStyle, routeTailStartIndex, TEAM_MAP_CLUSTER_RADIUS_KM } from "../app/crm/utils/location-map-clusters.ts";
import { incidentTypeFromHealth, shouldEscalateIncident } from "../lib/domain/tracking-incidents.ts";
import { TrackingConsentBody } from "../lib/schemas.ts";

test("location confidence uses accuracy, capture age, and mock evidence", () => {
  const receivedAt = new Date("2026-08-31T10:00:10.000Z");
  assert.equal(assessLocationQuality({ accuracy: 8, capturedAt: "2026-08-31T10:00:05.000Z", receivedAt }).quality, "HIGH");
  assert.equal(assessLocationQuality({ accuracy: 35, capturedAt: "2026-08-31T09:59:20.000Z", receivedAt }).quality, "MEDIUM");
  const mocked = assessLocationQuality({ accuracy: 1, capturedAt: "2026-08-31T10:00:09.000Z", receivedAt, isMocked: true });
  assert.equal(mocked.quality, "LOW");
  assert.ok(mocked.reasons.includes("MOCK_LOCATION_REPORTED"));
});

test("device health distinguishes live, recovery, restriction, delay, and offline", () => {
  const now = new Date("2026-08-31T10:00:00.000Z");
  const ready = { checkedIn: true, now, foregroundPermission: true, backgroundPermission: true, locationServicesEnabled: true, serviceRunning: true, batteryOptimizationExempt: true, backgroundRestricted: false };
  assert.equal(assessDeviceSync({ ...ready, lastHealthAt: "2026-08-31T09:59:55.000Z", lastCapturedAt: "2026-08-31T09:59:56.000Z", queueDepth: 0 }).state, "LIVE");
  assert.equal(assessDeviceSync({ ...ready, lastHealthAt: "2026-08-31T09:59:55.000Z", queueDepth: 4 }).state, "LIVE");
  assert.equal(assessDeviceSync({ ...ready, lastHealthAt: "2026-08-31T09:59:55.000Z", queueDepth: 12 }).state, "RECOVERING");
  assert.equal(assessDeviceSync({ ...ready, backgroundRestricted: true, lastHealthAt: now }).state, "ATTENTION");
  // Phones upload in 15-second batches: 30 s is still live, >45 s delayed, >2 min offline.
  assert.equal(assessDeviceSync({ ...ready, lastHealthAt: "2026-08-31T09:59:30.000Z" }).state, "LIVE");
  assert.equal(assessDeviceSync({ ...ready, lastHealthAt: "2026-08-31T09:59:00.000Z" }).state, "DELAYED");
  assert.equal(assessDeviceSync({ ...ready, lastHealthAt: "2026-08-31T09:57:30.000Z" }).state, "OFFLINE");
  // Missing "Allow all the time" is no longer an attention state.
  assert.equal(assessDeviceSync({ ...ready, backgroundPermission: false, lastHealthAt: now }).state, "LIVE");
});

test("stationary points become a derived stay without changing raw evidence", () => {
  const input = [
    { id: "a", latitude: 23.78000, longitude: 90.40000, accuracy: 8, capturedAt: "2026-08-31T10:00:00.000Z", trackingSessionId: "s1" },
    { id: "b", latitude: 23.78002, longitude: 90.40001, accuracy: 9, capturedAt: "2026-08-31T10:05:00.000Z", trackingSessionId: "s1" },
    { id: "c", latitude: 23.78001, longitude: 90.40002, accuracy: 10, capturedAt: "2026-08-31T10:10:00.000Z", trackingSessionId: "s1" },
    { id: "d", latitude: 23.79000, longitude: 90.41000, accuracy: 12, capturedAt: "2026-08-31T10:12:00.000Z", trackingSessionId: "s1" },
  ];
  const stays = detectDwellSegments(input);
  assert.equal(stays.length, 1);
  assert.equal(stays[0].durationMinutes, 10);
  assert.equal(stays[0].confidence, "HIGH");
  assert.equal(input.length, 4);
});

test("device reliability center scores healthy recovery update and OEM guidance", () => {
  const now = new Date("2026-08-31T10:00:00.000Z");
  const healthy = assessDeviceReliability({ checkedIn: true, now, device: {
    buildNumber: 24,
    manufacturer: "Samsung",
    foregroundPermission: true,
    backgroundPermission: true,
    locationServicesEnabled: true,
    lastHealthAt: "2026-08-31T09:59:55.000Z",
    lastCapturedAt: "2026-08-31T09:59:56.000Z",
    serviceRunning: true,
    batteryOptimizationExempt: true,
    backgroundRestricted: false,
    queueDepth: 0,
    lastQuality: "HIGH",
  } });
  assert.equal(healthy.status, "HEALTHY");
  assert.equal(healthy.score, 100);
  const attention = assessDeviceReliability({ checkedIn: true, now, device: {
    buildNumber: 23,
    manufacturer: "Samsung",
    foregroundPermission: true,
    backgroundPermission: true,
    locationServicesEnabled: true,
    lastHealthAt: "2026-08-31T09:59:55.000Z",
    serviceRunning: true,
    batteryOptimizationExempt: false,
    backgroundRestricted: true,
    queueDepth: 12,
    lastQuality: "LOW",
  } });
  assert.equal(attention.status, "ATTENTION");
  assert.equal(attention.appUpdateRequired, true);
  assert.ok(attention.recommendations.some((item) => item.includes("Samsung")));
});

test("team map groups dense overview points and keeps street-level markers separate", () => {
  const points = [
    { id: "a", name: "A", latitude: 23.78000, longitude: 90.40000 },
    { id: "b", name: "B", latitude: 23.78004, longitude: 90.40004 },
    { id: "c", name: "C", latitude: 24.10000, longitude: 90.80000 },
  ];
  const overview = clusterMapPoints(points, 11);
  assert.ok(overview.some((cluster) => cluster.members.length === 2));
  const street = clusterMapPoints(points, 16);
  assert.equal(street.length, 3);
  assert.ok(street.every((cluster) => cluster.members.length === 1));
  assert.equal(clusterExpansionZoom(11), 15);
  assert.equal(clusterExpansionZoom(14), 17);
});

test("dense movement routes keep endpoints and evenly sampled evidence", () => {
  assert.deepEqual(routeMarkerIndexes(0), []);
  assert.deepEqual(routeMarkerIndexes(1), [0]);
  const indexes = routeMarkerIndexes(1_200);
  assert.equal(indexes.length, 26);
  assert.equal(indexes[0], 0);
  assert.equal(indexes.at(-1), 1_199);
  assert.equal(new Set(indexes).size, indexes.length);
  assert.deepEqual([...indexes].sort((left, right) => left - right), indexes);
  assert.equal(routeTailStartIndex(1_200), 1_160);
  assert.equal(routeTailStartIndex(12), 0);
});

test("team map uses strict five-kilometer professional groups", () => {
  const points = [
    { id: "a", latitude: 23.7800, longitude: 90.4000 },
    { id: "b", latitude: 23.8100, longitude: 90.4000 },
    { id: "c", latitude: 23.8600, longitude: 90.4000 },
  ];
  const overview = clusterMapPoints(points, 11);
  assert.equal(overview.length, 2);
  assert.equal(overview[0].members.length, 2);
  assert.equal(TEAM_MAP_CLUSTER_RADIUS_KM, 5);
  assert.ok(overview.every((cluster) => cluster.members.length < 3), "A chained centroid must not stretch a group beyond five kilometers.");
});

test("movement route makes recent segments visually stronger", () => {
  const oldest = routeSegmentStyle(0, 5);
  const newest = routeSegmentStyle(4, 5);
  assert.ok(newest.opacity > oldest.opacity);
  assert.ok(newest.weight > oldest.weight);
});

test("incident classification and escalation remain evidence led", () => {
  assert.equal(incidentTypeFromHealth({ reason: "Required access unavailable", backgroundPermission: false }), "PERMISSION_REVOKED");
  assert.equal(incidentTypeFromHealth({ reason: "Service is not running", serviceRunning: false }), "SERVICE_STOPPED");
  assert.equal(incidentTypeFromHealth({ reason: "Android restriction", backgroundRestricted: true }), "BACKGROUND_RESTRICTED");
  const now = new Date("2026-08-31T10:10:00.000Z");
  assert.equal(shouldEscalateIncident({ status: "OPEN", startedAt: new Date("2026-08-31T10:00:00.000Z"), escalatedAt: null }, now, 600), true);
  assert.equal(shouldEscalateIncident({ status: "RECOVERED", startedAt: new Date("2026-08-31T09:00:00.000Z"), escalatedAt: null }, now, 60), false);
});

test("native reliability permission report accepts complete Android evidence", () => {
  const parsed = TrackingConsentBody.parse({
    action: "PERMISSION_STATUS",
    deviceId: "f4f6f6a5-b953-4e48-97dc-8ed85477d54d",
    platform: "android",
    appVersion: "1.3.0",
    buildNumber: 15,
    foregroundPermission: true,
    backgroundPermission: true,
    locationServicesEnabled: true,
    policyVersion: 2,
    reliabilityEvidence: {
      batteryOptimizationExempt: true,
      backgroundRestricted: false,
      workSessionActive: true,
      trackingSessionId: "tracking-1",
      recoveryPending: false,
      lastBootAt: 1,
      lastPackageReplacedAt: 1,
      lastRecoverySignalAt: 1,
      lastTrackingActivatedAt: 1,
      lastTrackingStoppedAt: 0,
      lastComplianceIncidentAt: 0,
      lastHandledProcessExitAt: 0,
      lastComplianceIncidentReason: null,
      androidApiLevel: 36,
      locationServiceRunning: true,
      batteryLevelPercent: 72,
      powerSaveMode: false,
    },
  });
  assert.equal(parsed.reliabilityEvidence?.locationServiceRunning, true);
  assert.equal(parsed.reliabilityEvidence?.batteryLevelPercent, 72);
});
