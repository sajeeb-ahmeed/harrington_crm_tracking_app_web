import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const read = (relativePath) => readFile(new URL(relativePath, import.meta.url), "utf8");
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mobileRoot = process.env.HARRINGTON_FIELD_ROOT ? path.resolve(process.env.HARRINGTON_FIELD_ROOT) : path.join(webRoot, "harrington-field");
const readMobile = (relativePath) => readFile(path.join(mobileRoot, relativePath), "utf8");
let mobileAvailable = true;
try { await access(path.join(mobileRoot, "package.json")); } catch { mobileAvailable = false; }

test("dashboard uses a key-free OpenStreetMap layer with required attribution", async () => {
  const [overview, map, config, server, packageJson] = await Promise.all([
    read("../app/crm/features/overview/Overview.tsx"),
    read("../app/crm/features/overview/DashboardLiveMap.tsx"),
    read("../next.config.ts"),
    read("../server.ts"),
    read("../package.json"),
  ]);
  assert.match(overview, /DashboardLiveMap/);
  assert.match(map, /https:\/\/tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png/);
  assert.match(map, /OpenStreetMap<\/a> contributors/);
  assert.match(map, /location:update/);
  assert.match(map, /location:zone/);
  assert.match(map, /employee\.attendance && employee\.lastLocation/);
  assert.match(config, /https:\/\/tile\.openstreetmap\.org/);
  assert.match(server, /https:\/\/tile\.openstreetmap\.org/);
  assert.doesNotMatch(packageJson, /react-google-maps/);
});

test("attendance response exposes an authoritative today-work summary", async () => {
  const route = await read("../app/api/attendance/route.ts");
  assert.match(route, /todayWorkingSeconds/);
  assert.match(route, /workingSeconds:\s*todayWorkingSeconds/);
  assert.match(route, /activeSince:\s*active\?\.checkInTime/);
  assert.match(route, /sessions:\s*todayRows\.map/);
  assert.match(route, /workingSeconds:\s*Math\.max\(0, Math\.floor\(\(end - start\) \/ 1_000\)\)/);
  assert.match(route, /generatedAt:\s*generatedAt\.toISOString/);
});

test("field app stays focused on hours and check-in while remaining transparent", { skip: mobileAvailable ? false : "Set HARRINGTON_FIELD_ROOT to run cross-project mobile assertions." }, async () => {
  const [home, visits, discover, bottomNav, navigation, profile, consent, permissions, ui, assets] = await Promise.all([
    readMobile("src/screens/HomeScreen.tsx"),
    readMobile("src/screens/VisitsScreen.tsx"),
    readMobile("src/screens/DiscoverScreen.tsx"),
    readMobile("src/components/FieldBottomNav.tsx"),
    readMobile("src/navigation/index.tsx"),
    readMobile("src/screens/ProfileScreen.tsx"),
    readMobile("src/screens/ConsentScreen.tsx"),
    readMobile("src/tracking/permissions.ts"),
    readMobile("src/components/ui.tsx"),
    readMobile("scripts/generate-assets.mjs"),
  ]);
  assert.match(home, /Today&apos;s working time/);
  assert.match(home, /Check out/);
  assert.match(home, /Check in/);
  assert.match(home, />Field visit<\/Text>/);
  assert.match(home, /field-visit session/);
  assert.match(home, /closes automatically at checkout/);
  assert.match(home, /profile photo/);
  assert.match(home, /CURRENT WORK AREA/);
  assert.doesNotMatch(home, /CURRENT LOCATION/);
  assert.match(home, /name="briefcase"/);
  assert.match(home, /name="calendar"/);
  assert.match(home, /Discover Harrington/);
  assert.match(home, /emerald-brass-shower-hero-v2\.(?:png|webp)/);
  assert.match(visits, /todaySessions/);
  assert.match(visits, /Work session/);
  assert.match(discover, /Explore collections/);
  assert.match(discover, /harrington\.com\.co/);
  assert.match(bottomNav, /route: "Home"/);
  assert.match(bottomNav, /route: "Visits"/);
  assert.match(bottomNav, /route: "Discover"/);
  assert.match(bottomNav, /route: "Profile"/);
  assert.match(navigation, /name="Visits"/);
  assert.match(navigation, /name="Discover"/);
  assert.match(navigation, /name="Profile"/);
  assert.match(profile, /Change profile photo/);
  assert.match(profile, /About me/);
  assert.match(profile, /Professional bio/);
  assert.match(profile, /Save profile changes/);
  assert.match(profile, /profileFromAccount/);
  assert.match(profile, /Showing your saved profile/);
  assert.match(profile, /\/api\/photos/);
  assert.match(profile, /\/api\/profile/);
  assert.match(permissions, /reverseGeocodeAsync/);
  assert.match(permissions, /placeLabel/);
  assert.doesNotMatch(home, /Current work state|Offline queue|Current zone|Tracking mode/);
  assert.doesNotMatch(navigation, /SettingsScreen/);
  assert.doesNotMatch(bottomNav, /Settings/);
  assert.match(consent, /collect precise foreground and background work location/);
  assert.match(ui, /harrington-wordmark\.png/);
  assert.match(assets, /harrington-mark\.png/);
  assert.match(assets, /harrington-wordmark\.png/);
});

test("field app keeps stationary heartbeats and forces sync recovery on resume", { skip: mobileAvailable ? false : "Set HARRINGTON_FIELD_ROOT to run cross-project mobile assertions." }, async () => {
  const [service, uploader] = await Promise.all([
    readMobile("src/tracking/service.ts"),
    readMobile("src/tracking/uploader.ts"),
  ]);
  assert.match(service, /distanceInterval: 0/);
  assert.match(service, /deferredUpdatesInterval: intervalMs/);
  assert.match(service, /recoverTrackingNow/);
  assert.match(service, /AppState\.addEventListener\("change"/);
  assert.match(service, /flush\(runtime\.trackingSessionId, \{ force: true \}\)/);
  assert.match(uploader, /if \(force\) clearSessionBackoff/);
});

test("consent, devices, and idempotent offline checkout are durable contracts", { skip: mobileAvailable ? false : "Set HARRINGTON_FIELD_ROOT to run cross-project mobile assertions." }, async () => {
  const [models, tables, consentRoute, attendance, queue, database, sync] = await Promise.all([
    read("../db/models/enterprise.ts"),
    read("../db/sql-tables.ts"),
    read("../app/api/tracking/consent/route.ts"),
    read("../app/api/attendance/route.ts"),
    readMobile("src/tracking/queue.ts"),
    readMobile("src/storage/database.ts"),
    readMobile("src/tracking/attendanceSync.ts"),
  ]);
  assert.match(tables, /TrackingConsent: "crm_tracking_consents"/);
  assert.match(tables, /LocationDevice: "crm_location_devices"/);
  assert.match(models, /status: "ACTIVE" \| "REVOKED"/);
  assert.match(consentRoute, /LOCATION_CONSENT_ACCEPTED/);
  assert.match(consentRoute, /LOCATION_CONSENT_REVOKED/);
  assert.match(attendance, /checkInIdempotencyKey/);
  assert.match(attendance, /checkOutIdempotencyKey/);
  assert.match(database, /pending_attendance_actions/);
  assert.match(queue, /enqueueCheckout/);
  assert.match(sync, /syncPendingCheckout/);
  assert.match(sync, /occurredAt: pending\.createdAt/);
});

test("admin current-location response includes attendance and device health", async () => {
  const [route, currentPlace, workspaceSource, teamMap, employeeMovementMaps, workspaceModel, checkpoint, batch, models, layout] = await Promise.all([
    read("../app/api/locations/route.ts"),
    read("../lib/domain/current-place.ts"),
    read("../app/crm/enterprise/LocationWorkspace.tsx"),
    read("../app/crm/hooks/useLocationTeamMap.ts"),
    read("../app/crm/hooks/useEmployeeMovementMaps.ts"),
    read("../app/crm/enterprise/location-workspace-model.ts"),
    read("../lib/domain/checkpoint-tracking.ts"),
    read("../app/api/locations/batch/route.ts"),
    read("../db/models/enterprise.ts"),
    read("../app/layout.tsx"),
  ]);
  const workspace = `${workspaceSource}\n${teamMap}\n${employeeMovementMaps}\n${workspaceModel}`;
  assert.match(route, /trackingHealth/);
  assert.match(route, /permission_denied/);
  assert.match(route, /gps_disabled/);
  assert.match(route, /attendanceDurationMinutes/);
  assert.match(route, /currentPlace/);
  assert.match(currentPlace, /street:/);
  assert.match(currentPlace, /area:/);
  assert.match(currentPlace, /city:/);
  assert.match(currentPlace, /profile\/base address/);
  assert.match(currentPlace, /Live GPS/);
  assert.match(route, /lastReportedLocation/);
  assert.match(route, /lastHeartbeatAt/);
  assert.match(route, /metadata: \{ mode: "history"/);
  assert.match(workspace, /employee\.attendance && employee\.lastLocation/);
  assert.match(workspace, /employee-map-avatar/);
  assert.match(workspace, /photoKey/);
  assert.match(workspace, /currentPlaceText/);
  assert.match(workspace, /Checked in · Device heartbeat offline/);
  assert.match(route, /trackingDiagnostics/);
  assert.match(workspace, /Captured on device/);
  assert.match(workspace, /Received by server/);
  assert.match(workspace, /Current street-level location/);
  assert.match(workspace, /Open in Google Maps/);
  assert.match(workspace, /Exact coordinates/);
  assert.match(checkpoint, /provider: "device"/);
  assert.match(checkpoint, /lastPlaceId/);
  assert.match(batch, /latestForRealtime/);
  assert.match(batch, /lastReportedLocation/);
  assert.match(models, /lastHeartbeatAt/);
  assert.match(workspace, /Place not resolved/);
  assert.match(workspace, /leaflet\.polyline/);
  assert.match(workspace, /point\.verification !== "UNVERIFIED"/);
  assert.match(workspace, /IMPLIED_SPEED_OVER_120_KMH/);
  assert.match(layout, /httpEquiv="Content-Security-Policy"/);
});
