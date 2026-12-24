import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { AppRegistry, AppState, NativeModules, Platform } from "react-native";
import { ApiError, apiJson } from "../api/client";
import { DevicePreferences, LOCATION_CONSENT_VERSION, Session } from "../auth/session";
import { ENV } from "../config/env";
import { useAppStore } from "../state/store";
import type {
  CapturedPosition,
  Geofence,
  TrackingConfig,
  TrackingSession,
} from "../types/contracts";
import { getTrackingPermissions, reverseGeocodePlaceLabel } from "./permissions";
import {
  containingGeofence,
  evaluatePolicy,
  getAttendanceState,
  getConfig,
} from "./policy";
import { Queue } from "./queue";
import { flush } from "./uploader";
import { MotionDetector, selectPowerPlan, uploadDue, type BatteryState, type PowerPlan } from "./powerPlan";
import { sendDeviceHealth } from "./health";
import { syncPendingCheckout } from "./attendanceSync";
import { subscribeNetworkRecovery } from "./networkRecovery";
import { withDeadline } from "../api/deadline";
import { singleFlight } from "../api/singleFlight";
import { rememberWorkSession } from "./workSessionSnapshot";
import { correctDeviceTimestamp } from "../api/clock";
import {
  acknowledgeNativeProcessExit,
  getNativeReliabilityEvidence,
  recordBackgroundStop,
  recordNativeComplianceIncident,
  setNativeWorkSessionState,
} from "./nativeReliability";

const LOCATION_TASK_NAME = "harrington-field-location-v1";
const GEOFENCE_TASK_NAME = "harrington-field-geofence-v1";

let initialized = false;
let initializing: Promise<void> | null = null;
let monitorTimer: ReturnType<typeof setInterval> | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let uploadDebounce: ReturnType<typeof setTimeout> | null = null;
let locationFingerprint = "";
let geofenceFingerprint = "";
let recovery: Promise<void> | null = null;
let recoveryPosition: Promise<Location.LocationObject> | null = null;
let networkRecoverySubscription: (() => void) | null = null;
let mandatorySignOut: Promise<void> | null = null;
let appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;
let activeGeofenceIdentifier: string | null = null;
let lastBackgroundPolicyCheckAt = 0;
let lastHealthSentAt = 0;
let lastResolvedPlace: { latitude: number; longitude: number; label: string | null; resolvedAt: number } | null = null;

// Battery-aware sampling: see powerPlan.ts.
const motion = new MotionDetector();
let battery: BatteryState = { levelPercent: null, powerSaveMode: false };
let lastBatteryCheckAt = 0;
let currentPlan: PowerPlan = selectPowerPlan("MOVING", battery);
let lastUploadAt = 0;
const BATTERY_CHECK_MS = 2 * 60_000;

function desiredPlan() {
  return selectPowerPlan(motion.mode, battery);
}


async function refreshBatteryIfDue(force = false) {
  if (!force && Date.now() - lastBatteryCheckAt < BATTERY_CHECK_MS) return;
  lastBatteryCheckAt = Date.now();
  const evidence = await getNativeReliabilityEvidence().catch(() => null);
  if (!evidence) return;
  battery = {
    levelPercent: typeof evidence.batteryLevelPercent === "number" && evidence.batteryLevelPercent >= 0 ? evidence.batteryLevelPercent : null,
    powerSaveMode: evidence.powerSaveMode === true,
  };
}

function locationTaskOptions(): Location.LocationTaskOptions {
  return {
    // One fixed GPS request. It is never re-registered at runtime: changing a
    // running request stalled Android's background delivery in testing.
    accuracy: Location.Accuracy.High,
    activityType: Location.ActivityType.Fitness,
    timeInterval: ENV.LOCATION_SAMPLE_MS,
    // Time-driven even when stationary: the server needs a heartbeat to show the
    // employee as live, and a distance filter delays the first fix after
    // connectivity or location services recover.
    distanceInterval: 0,
    deferredUpdatesDistance: 0,
    deferredUpdatesInterval: ENV.LOCATION_SAMPLE_MS,
    deferredUpdatesTimeout: ENV.LOCATION_SAMPLE_MS,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: "Harrington Field · work session active",
      notificationBody:
        "Field activity is being recorded under your team's policy.",
      notificationColor: "#12304A",
      killServiceOnDestroy: false,
    },
  };
}

function uploadIfDue(trackingSessionId: string, force = false) {
  if (!uploadDue({ now: Date.now(), lastUploadAt, plan: currentPlan, queued: Queue.count(trackingSessionId), force })) return;
  lastUploadAt = Date.now();
  void flushAndFollow(trackingSessionId);
}

const PLACE_LABEL_REFRESH_MS = 2 * 60_000;
const PLACE_LABEL_MOVEMENT_METERS = 60;

function pointDistanceMeters(
  left: { latitude: number; longitude: number },
  right: { latitude: number; longitude: number },
) {
  const radians = (value: number) => value * Math.PI / 180;
  const deltaLatitude = radians(right.latitude - left.latitude);
  const deltaLongitude = radians(right.longitude - left.longitude);
  const latitude1 = radians(left.latitude);
  const latitude2 = radians(right.latitude);
  const haversine = Math.sin(deltaLatitude / 2) ** 2
    + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(deltaLongitude / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

const capturedPosition = (location: Location.LocationObject): CapturedPosition => {
  const accuracy = Math.min(100_000, Math.max(0, location.coords.accuracy ?? 0));
  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracy,
    capturedAt: new Date(correctDeviceTimestamp(location.timestamp)).toISOString(),
    positionSource: accuracy <= 100 ? "gps" : "network",
    foreground: AppState.currentState === "active",
    // The batch API validates speed <= 200 m/s and heading <= 360 degrees and
    // rejects the whole batch otherwise; a single glitched GNSS sample used to
    // block every later upload from that phone.
    speedMetersPerSecond: location.coords.speed != null && location.coords.speed >= 0 && location.coords.speed <= 200 ? location.coords.speed : null,
    headingDegrees: location.coords.heading != null && location.coords.heading >= 0 && location.coords.heading <= 360 ? location.coords.heading : null,
    isMocked: location.mocked === true,
  };
};

async function capturedPositionWithPlace(
  location: Location.LocationObject,
  force = false,
): Promise<CapturedPosition> {
  const point = capturedPosition(location);
  const moved = lastResolvedPlace
    ? pointDistanceMeters(lastResolvedPlace, point)
    : Number.POSITIVE_INFINITY;
  const expired = !lastResolvedPlace || Date.now() - lastResolvedPlace.resolvedAt >= PLACE_LABEL_REFRESH_MS;
  if (force || moved >= PLACE_LABEL_MOVEMENT_METERS || expired) {
    const label = await reverseGeocodePlaceLabel(point.latitude, point.longitude);
    lastResolvedPlace = {
      latitude: point.latitude,
      longitude: point.longitude,
      label,
      resolvedAt: Date.now(),
    };
  }
  const resolved = lastResolvedPlace;
  const labelIsNearby = resolved
    ? pointDistanceMeters(resolved, point) <= PLACE_LABEL_MOVEMENT_METERS * 2
    : false;
  return { ...point, placeLabel: labelIsNearby ? resolved?.label ?? null : null };
}

// The location task must never wait for the network: Android delivers location
// tasks one at a time, and a task that does not finish blocks every later point.
// Place names are looked up alongside and attached to the following points.
let placeLookup: Promise<void> | null = null;
function cachedPlaceLabel(point: { latitude: number; longitude: number }) {
  const resolved = lastResolvedPlace;
  return resolved && pointDistanceMeters(resolved, point) <= PLACE_LABEL_MOVEMENT_METERS * 2 ? resolved.label : null;
}
function refreshPlaceLabelInBackground(point: { latitude: number; longitude: number }) {
  if (placeLookup) return;
  const moved = lastResolvedPlace ? pointDistanceMeters(lastResolvedPlace, point) : Number.POSITIVE_INFINITY;
  const expired = !lastResolvedPlace || Date.now() - lastResolvedPlace.resolvedAt >= PLACE_LABEL_REFRESH_MS;
  if (moved < PLACE_LABEL_MOVEMENT_METERS && !expired) return;
  placeLookup = reverseGeocodePlaceLabel(point.latitude, point.longitude)
    .then((label) => {
      lastResolvedPlace = { latitude: point.latitude, longitude: point.longitude, label, resolvedAt: Date.now() };
      if (label) useAppStore.getState().set({ currentPlace: label });
    })
    .catch(() => undefined)
    .finally(() => { placeLookup = null; });
}

function setQueueCount() {
  useAppStore.getState().set({ queueCount: Queue.count() });
}

function mandatoryLocationReady(permissions: Awaited<ReturnType<typeof getTrackingPermissions>>) {
  return permissions.foreground && permissions.servicesEnabled;
}

async function recordMandatoryPermissionIncident(
  permissions: Awaited<ReturnType<typeof getTrackingPermissions>>,
) {
  const account = useAppStore.getState().account ?? await Session.getAccount();
  if (!account?.id) return;
  const recordedAt = new Date().toISOString();
  const reason = permissions.servicesEnabled
    ? "LOCATION_PERMISSION_REQUIRED" as const
    : "LOCATION_SERVICE_DISABLED" as const;
  await Promise.all([
    DevicePreferences.setPermissionDecision({
      accountId: account.id,
      recordedAt,
      foregroundPermission: permissions.foreground,
      backgroundPermission: permissions.background,
      locationServicesEnabled: permissions.servicesEnabled,
      source: "RUNTIME_CHECK",
    }),
    DevicePreferences.setPendingPermissionIncident({
      accountId: account.id,
      recordedAt,
      foregroundPermission: permissions.foreground,
      backgroundPermission: permissions.background,
      locationServicesEnabled: permissions.servicesEnabled,
      source: "RUNTIME_CHECK",
      reason,
    }),
  ]);
  Queue.logCompliance("MANDATORY_LOCATION_ACCESS_UNAVAILABLE", {
    accountId: account.id,
    recordedAt,
    foregroundPermission: permissions.foreground,
    backgroundPermission: permissions.background,
    locationServicesEnabled: permissions.servicesEnabled,
    reason,
  });
  await recordNativeComplianceIncident(reason);
}

async function recordStoppedProcessIncident(
  permissions: Awaited<ReturnType<typeof getTrackingPermissions>>,
) {
  const reliability = await getNativeReliabilityEvidence();
  const exit = reliability.lastProcessExit;
  if (
    !reliability.workSessionActive ||
    !exit?.userRequested ||
    exit.timestamp <= reliability.lastHandledProcessExitAt ||
    exit.timestamp <= reliability.lastTrackingActivatedAt
  ) return false;

  const account = useAppStore.getState().account ?? await Session.getAccount();
  if (!account?.id) return false;
  const recordedAt = new Date(exit.timestamp).toISOString();
  const incident = {
    accountId: account.id,
    recordedAt,
    foregroundPermission: permissions.foreground,
    backgroundPermission: permissions.background,
    locationServicesEnabled: permissions.servicesEnabled,
    source: "RUNTIME_CHECK" as const,
    reason: "APP_PROCESS_STOPPED_DURING_WORK_SESSION" as const,
  };
  await Promise.all([
    DevicePreferences.setPermissionDecision(incident),
    DevicePreferences.setPendingPermissionIncident(incident),
    recordNativeComplianceIncident(incident.reason),
    acknowledgeNativeProcessExit(exit.timestamp),
  ]);
  Queue.logCompliance("APP_PROCESS_STOPPED_DURING_WORK_SESSION", {
    ...incident,
    trackingSessionId: reliability.trackingSessionId,
    lastProcessExit: exit,
  });
  return true;
}

async function pauseForMandatoryLocationAccess(
  permissions: Awaited<ReturnType<typeof getTrackingPermissions>>,
  detectedIssue?: string,
) {
  if (mandatorySignOut) return mandatorySignOut;
  mandatorySignOut = (async () => {
    const missing = [
      !permissions.foreground ? "Location access" : null,
      !permissions.servicesEnabled ? "phone Location (GPS)" : null,
    ].filter(Boolean).join(", ");
    // Earlier builds signed the employee out here. A brief provider glitch,
    // an OEM permission screen or switching GPS off for a second therefore
    // logged people out and lost their place in the day. The incident is still
    // recorded for administrators; the employee stays signed in, the checked-in
    // session stays open on the server, and collection resumes automatically
    // as soon as access is restored.
    const issue = detectedIssue
      ? `Harrington Field detected ${detectedIssue}.`
      : `Location access needs attention: turn on ${missing || "the required location access"}.`;
    useAppStore.getState().set({
      trackingError: `${issue} Tap "Fix location access" to continue recording your work session.`,
      policyTracking: false,
      geofenceStandby: false,
    });
  })().finally(() => {
    mandatorySignOut = null;
  });
  return mandatorySignOut;
}

// The server answers 409 when this phone's session is no longer the active one
// (checked out elsewhere, or the employee checked in on another phone). Stop
// sharing right away instead of waiting for the next policy check.
let lastInactiveReconcileAt = 0;
function flushAndFollow(trackingSessionId: string) {
  return flush(trackingSessionId).then((result) => {
    if ((result?.status === "inactive" || result?.status === "ended") && Date.now() - lastInactiveReconcileAt > 10_000) {
      lastInactiveReconcileAt = Date.now();
      void reconcileTracking();
    }
    return result;
  }).catch(() => undefined);
}

function scheduleUpload(trackingSessionId: string) {
  if (uploadDebounce) clearTimeout(uploadDebounce);
  uploadDebounce = setTimeout(() => {
    void flushAndFollow(trackingSessionId);
  }, ENV.UPLOAD_DEBOUNCE_MS);
}

function startFlushTimer(trackingSessionId: string) {
  if (flushTimer) clearInterval(flushTimer);
  flushTimer = setInterval(() => {
    void refreshBatteryIfDue().then(() => { currentPlan = desiredPlan(); }).catch(() => undefined);
    uploadIfDue(trackingSessionId);
    if (Date.now() - lastHealthSentAt >= ENV.HEALTH_REPORT_MS) {
      lastHealthSentAt = Date.now();
      void sendDeviceHealth(trackingSessionId).catch(() => undefined);
    }
  }, ENV.UPLOAD_DEBOUNCE_MS);
  scheduleUpload(trackingSessionId);
  lastHealthSentAt = Date.now();
  void sendDeviceHealth(trackingSessionId).catch(() => undefined);
}

function stopFlushTimer() {
  if (flushTimer) clearInterval(flushTimer);
  if (uploadDebounce) clearTimeout(uploadDebounce);
  flushTimer = null;
  uploadDebounce = null;
}

async function settleNativeStop(work: Promise<unknown>, timeoutMs = 3_000) {
  await Promise.race([
    work.then(() => undefined).catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

async function stopLocationUpdates() {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)) {
      await settleNativeStop(Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME));
    }
  } catch {
    // Permission revocation can make the Location API fail during teardown.
  }
  try {
    if (await TaskManager.isTaskRegisteredAsync(LOCATION_TASK_NAME)) {
      await settleNativeStop(TaskManager.unregisterTaskAsync(LOCATION_TASK_NAME));
    }
  } catch {
    // Android also removes the unauthorized service as the app transitions.
  }
  locationFingerprint = "";
}

async function stopGeofencing() {
  try {
    if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME)) {
      await settleNativeStop(Location.stopGeofencingAsync(GEOFENCE_TASK_NAME));
    }
  } catch {
    // Permission revocation can make the Location API fail during teardown.
  }
  try {
    if (await TaskManager.isTaskRegisteredAsync(GEOFENCE_TASK_NAME)) {
      await settleNativeStop(TaskManager.unregisterTaskAsync(GEOFENCE_TASK_NAME));
    }
  } catch {
    // The task is already inactive from the application's perspective.
  }
  geofenceFingerprint = "";
  activeGeofenceIdentifier = null;
}

async function stopNativeTracking() {
  await Promise.all([stopLocationUpdates(), stopGeofencing()]);
  if (Platform.OS === "android") {
    const service = NativeModules.HarringtonWorkSessionService as
      | { stopLocationService?: () => Promise<boolean> }
      | undefined;
    try {
      await settleNativeStop(
        service?.stopLocationService?.() ?? Promise.resolve(false),
      );
    } catch {
      // The module is absent only in an obsolete/native-incompatible build.
    }
  }
}

async function configureGeofences(geofences: Geofence[]) {
  const supportedLimit = Platform.OS === "ios" ? 20 : 100;
  const supportedGeofences = geofences.slice(0, supportedLimit);
  const fingerprint = JSON.stringify(
    supportedGeofences.map((item) => [
      item.id,
      item.latitude,
      item.longitude,
      item.radiusMeters,
    ]),
  );
  // Android rejects every geofencing call (even "is it running?") without
  // "Allow all the time". Work sessions no longer need geofences or that
  // permission, so a missing permission must never break tracking setup.
  if (supportedGeofences.length === 0) {
    await stopGeofencing();
    geofenceFingerprint = fingerprint;
    return;
  }
  let started = false;
  try {
    started = await Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME);
    if (started && fingerprint === geofenceFingerprint) return;
    if (started) await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME);
  } catch {
    return;
  }

  if (supportedGeofences.length > 0) {
    await Location.startGeofencingAsync(
      GEOFENCE_TASK_NAME,
      supportedGeofences.map((item) => ({
        identifier: item.id,
        latitude: item.latitude,
        longitude: item.longitude,
        radius: Math.max(50, item.radiusMeters),
        notifyOnEnter: true,
        notifyOnExit: true,
      })),
    );
  }
  geofenceFingerprint = fingerprint;
}

async function startLocationUpdates() {
  // Checked-in work sessions use a fixed five-second capture target. The
  // server policy value remains available for compatibility, but an older
  // stored 15/30-second setting must not slow an already deployed client.
  const fingerprint = `${ENV.LOCATION_SAMPLE_MS}:time-driven-v3`;
  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if (started && fingerprint === locationFingerprint) return;
  if (started && AppState.currentState !== "active") {
    // Never stop the service from the background: Android 12+ refuses to start
    // a new foreground service there, which left employees checked in with no
    // location. A fresh headless JS process does not remember the fingerprint;
    // adopt the running task.
    locationFingerprint = fingerprint;
    return;
  }
  // In the foreground always (re)start. After the app is swiped away or
  // force-stopped Android still reports the task as "started" although no
  // service is running; adopting it left the employee checked in with no
  // continuous location (only occasional one-shot fixes).
  if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);

  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, locationTaskOptions());
  locationFingerprint = fingerprint;
}

async function initialize() {
  if (initialized) return;
  if (initializing) return initializing;

  initializing = (async () => {
    const [taskManagerAvailable, backgroundLocationAvailable] =
      await Promise.all([
        TaskManager.isAvailableAsync(),
        Location.isBackgroundLocationAvailableAsync(),
      ]);
    if (!taskManagerAvailable || !backgroundLocationAvailable) {
      throw new Error(
        "Background location is unavailable in this build or on this device.",
      );
    }
    initialized = true;
  })().finally(() => {
    initializing = null;
  });
  return initializing;
}

async function getPolicyPoint(config: TrackingConfig) {
  const activeGeofence = config.geofences.find(
    (geofence) => geofence.id === activeGeofenceIdentifier,
  );
  if (activeGeofence) {
    return {
      latitude: activeGeofence.latitude,
      longitude: activeGeofence.longitude,
    };
  }
  if (config.mode !== "WORK_HOURS_GEOFENCE") return null;
  const lastKnown = await Location.getLastKnownPositionAsync({
    maxAge: 5 * 60_000,
    requiredAccuracy: 250,
  });
  return lastKnown
    ? {
        latitude: lastKnown.coords.latitude,
        longitude: lastKnown.coords.longitude,
      }
    : null;
}

async function applyPolicy(config: TrackingConfig) {
  const attendance = await getAttendanceState();
  const previousTrackingSessionId = Queue.getRuntime().trackingSessionId;
  const currentDeviceId = await DevicePreferences.getDeviceId();
  const belongsToAnotherDevice = Boolean(
    attendance.today.checkedIn &&
    attendance.today.deviceId &&
    attendance.today.deviceId !== currentDeviceId,
  );
  const session = belongsToAnotherDevice ? null : attendance.tracking;
  // This phone's session ended elsewhere (checked out on the web, or the
  // employee checked in on another phone) while points were still queued.
  // Upload them to the closed session instead of leaving a gap in the route.
  // Also sweep any older session that still has unsent points (for example
  // from before an app update); the server accepts them for 7 days and answers
  // 410 after that, which clears them.
  const accountId = useAppStore.getState().account?.id;
  if (accountId) {
    const leftovers = new Set(Queue.pendingSessionIds());
    if (previousTrackingSessionId && Queue.count(previousTrackingSessionId) > 0) leftovers.add(previousTrackingSessionId);
    leftovers.delete(session?.id ?? "");
    for (const trackingSessionId of leftovers) Queue.scheduleHistoricalRecovery(accountId, trackingSessionId);
  }
  const point = await getPolicyPoint(config);
  const decision = evaluatePolicy(config, Boolean(session), point);
  activeGeofenceIdentifier = decision.currentZone?.id ?? null;

  useAppStore.getState().set({
    trackingSession: session,
    attendanceCheckedIn: attendance.today.checkedIn && !belongsToAnotherDevice,
    todayWorkingSeconds: attendance.today.workingSeconds,
    workingSummaryGeneratedAt: attendance.generatedAt,
    checkedInAt: attendance.today.activeSince,
    attendanceSessionId: attendance.today.activeSessionId,
    todaySessions: attendance.today.sessions || [],
    attendanceDeviceId: attendance.today.deviceId,
    attendanceRecoveryRequired: belongsToAnotherDevice,
    pendingCheckout: false,
    policy: config,
    currentZone: decision.currentZone?.name ?? null,
    trackingError: null,
  });
  rememberWorkSession();

  // A checked-in session is continuously time-driven. Geofence standby is no
  // longer allowed to pause delivery; zone membership is calculated from the
  // same five-second locations without registering an independent wake policy.
  await configureGeofences([]);

  if (decision.shouldTrack && session) {
    Queue.setRuntime({
      trackingSessionId: session.id,
      policyTracking: true,
    });
    useAppStore.getState().set({
      policyTracking: true,
      geofenceStandby: false,
    });
    await startLocationUpdates();
    await setNativeWorkSessionState(true, session.id);
    startFlushTimer(session.id);
    return;
  }

  stopFlushTimer();
  await stopLocationUpdates();
  await setNativeWorkSessionState(false, null);
  if (decision.geofenceStandby) {
    Queue.setRuntime({
      trackingSessionId: session?.id ?? null,
      policyTracking: false,
    });
    useAppStore.getState().set({
      policyTracking: false,
      geofenceStandby: true,
    });
  } else {
    await stopGeofencing();
    Queue.setRuntime({ trackingSessionId: null, policyTracking: false });
    useAppStore.getState().set({
      policyTracking: false,
      geofenceStandby: false,
    });
  }
}

async function executeReconciliation() {
  setQueueCount();
  const accountId = useAppStore.getState().account?.id ?? null;
  const pendingCheckout = accountId ? Queue.getPendingCheckout(accountId) : null;
  if (accountId && !pendingCheckout) void syncPendingCheckout().catch(() => undefined);
  if (pendingCheckout) {
    stopFlushTimer();
    await stopNativeTracking();
    Queue.setRuntime({ trackingSessionId: null, policyTracking: false });
    useAppStore.getState().set({
      attendanceCheckedIn: false,
      pendingCheckout: true,
      policyTracking: false,
      geofenceStandby: false,
      trackingSession: null,
      trackingError: "Offline — checkout is saved and will sync automatically.",
    });
    const result = await syncPendingCheckout();
    if (!result.synced) return;
    useAppStore.getState().set({ pendingCheckout: false, trackingError: null });
  }
  const [consent, permissions] = await Promise.all([
    DevicePreferences.getConsent(),
    getTrackingPermissions(),
  ]);
  if (consent && await recordStoppedProcessIncident(permissions)) {
    try {
      await reportPermissionState(permissions);
    } catch {
      // The durable incident remains in SecureStore until the next authenticated
      // connection; server-side stale-heartbeat detection covers the outage now.
    }
    await pauseForMandatoryLocationAccess(
      permissions,
      "that the work-session service was stopped from the phone settings",
    );
    // Fall through: when access is still granted, tracking restarts below.
  }
  if (consent && !mandatoryLocationReady(permissions)) {
    await recordMandatoryPermissionIncident(permissions);
  }
  try {
    await reportPermissionState(permissions);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 409 || error.status === 412)) {
      stopFlushTimer();
      await stopNativeTracking();
      Queue.setRuntime({ trackingSessionId: null, policyTracking: false });
      useAppStore.getState().set({
        consented: false,
        policyTracking: false,
        geofenceStandby: false,
        trackingError: "The current work-location consent must be accepted again.",
      });
      return;
    }
  }
  if (!consent) {
    stopFlushTimer();
    Queue.setRuntime({ trackingSessionId: null, policyTracking: false });
    useAppStore.getState().set({ policyTracking: false, geofenceStandby: false });
    try {
      await stopNativeTracking();
    } catch {
      // No active consent remains, so the service may not enqueue data.
    }
    return;
  }
  if (!permissions.foreground || !permissions.servicesEnabled) {
    // Only a missing permission stops the service. With the phone's Location
    // switch off Android simply delivers no positions and resumes by itself
    // when it is back on. Stopping the service here was permanent: Android does
    // not let an app in the background start it again, so the employee stayed
    // invisible until they opened the app.
    if (!permissions.foreground) {
      stopFlushTimer();
      // Keep the trackingSessionId so already-queued points can still upload
      // once access returns, but do not collect while access is missing.
      Queue.setRuntime({ trackingSessionId: Queue.getRuntime().trackingSessionId, policyTracking: false });
      await stopLocationUpdates();
    }
    // Attendance is still refreshed so the screen shows the real session.
    try {
      const attendance = await getAttendanceState();
      useAppStore.getState().set({
        attendanceCheckedIn: attendance.today.checkedIn,
        todayWorkingSeconds: attendance.today.workingSeconds,
        workingSummaryGeneratedAt: attendance.generatedAt,
        checkedInAt: attendance.today.activeSince,
        attendanceSessionId: attendance.today.activeSessionId,
        todaySessions: attendance.today.sessions || [],
        attendanceDeviceId: attendance.today.deviceId,
      });
      if (!attendance.today.checkedIn) {
        // The server ended the session, e.g. because Location stayed off.
        // Nothing is left to record, so the reminders must stop as well.
        stopFlushTimer();
        await stopNativeTracking();
        await setNativeWorkSessionState(false, null);
        Queue.setRuntime({ trackingSessionId: null, policyTracking: false });
        useAppStore.getState().set({ trackingSession: null, policyTracking: false, geofenceStandby: false, trackingError: null });
        return;
      }
    } catch {
      // Offline: keep the last known attendance state.
    }
    await pauseForMandatoryLocationAccess(permissions);
    return;
  }

  await initialize();
  const config = await getConfig();
  await applyPolicy(config);
}

/**
 * Re-sends this phone's stored consent. Used when the server answers 412 at
 * check-in (consent saved on the phone but never reached the server, e.g. the
 * network dropped right after the consent screen).
 */
export async function resendStoredConsent() {
  const account = useAppStore.getState().account ?? await Session.getAccount();
  const consent = await DevicePreferences.getConsent(account?.id);
  if (!consent) return false;
  const permissions = await getTrackingPermissions().catch(() => ({ foreground: false, background: false, servicesEnabled: true }));
  await apiJson("/api/tracking/consent", {
    method: "POST",
    body: JSON.stringify({
      action: "CONSENT",
      deviceId: await DevicePreferences.getDeviceId(),
      platform: Platform.OS === "android" || Platform.OS === "ios" ? Platform.OS : "unknown",
      appVersion: ENV.APP_VERSION,
      buildNumber: ENV.BUILD_NUMBER,
      foregroundPermission: permissions.foreground,
      backgroundPermission: permissions.background,
      locationServicesEnabled: permissions.servicesEnabled,
      policyVersion: LOCATION_CONSENT_VERSION,
    }),
  }, { retryTransient: true, timeoutMs: 20_000 });
  return true;
}

export async function reportPermissionState(current?: Awaited<ReturnType<typeof getTrackingPermissions>>) {
  const permissions = current ?? await getTrackingPermissions();
  const deviceId = await DevicePreferences.getDeviceId();
  const account = useAppStore.getState().account ?? await Session.getAccount();
  const incident = await DevicePreferences.getPendingPermissionIncident();
  const reliabilityEvidence = await getNativeReliabilityEvidence();
  await apiJson("/api/tracking/consent", {
    method: "POST",
    body: JSON.stringify({
      action: "PERMISSION_STATUS",
      deviceId,
      platform: Platform.OS === "android" || Platform.OS === "ios" ? Platform.OS : "unknown",
      appVersion: ENV.APP_VERSION,
      buildNumber: ENV.BUILD_NUMBER,
      foregroundPermission: permissions.foreground,
      backgroundPermission: permissions.background,
      locationServicesEnabled: permissions.servicesEnabled,
      policyVersion: LOCATION_CONSENT_VERSION,
      incidentDetectedAt: incident?.recordedAt,
      enforcementReason: incident?.reason,
      reliabilityEvidence,
    }),
  });
  if (account?.id) {
    await DevicePreferences.setPermissionDecision({
      accountId: account.id,
      recordedAt: new Date().toISOString(),
      foregroundPermission: permissions.foreground,
      backgroundPermission: permissions.background,
      locationServicesEnabled: permissions.servicesEnabled,
      source: "RUNTIME_CHECK",
    });
  }
  if (incident) await DevicePreferences.clearPendingPermissionIncident();
  return permissions;
}

// A single native call that never settles (seen around Android permission and
// settings transitions) used to keep this shared promise pending forever. Every
// location callback awaited it, so points silently stopped being recorded until
// the app was restarted. Bound each reconciliation so the next one can run.
const RECONCILIATION_DEADLINE_MS = 45_000;

const reconciliation = singleFlight<void>(3 * 60_000);

export function reconcileTracking() {
  return reconciliation(() => withDeadline(
    executeReconciliation(),
    RECONCILIATION_DEADLINE_MS,
    "Work-session status check is taking longer than expected. It will retry automatically.",
  ).catch((error) => {
    useAppStore.getState().set({
      trackingError:
        error instanceof Error
          ? error.message
          : "Could not refresh the tracking policy.",
    });
  }));
}

export async function activateTrackingAfterCheckIn(session: TrackingSession) {
  await initialize();
  motion.reset();
  await refreshBatteryIfDue(true);
  currentPlan = selectPowerPlan("MOVING", battery);
  lastUploadAt = 0;
  Queue.setRuntime({ trackingSessionId: session.id, policyTracking: true });
  useAppStore.getState().set({
    trackingSession: session,
    attendanceCheckedIn: true,
    policyTracking: true,
    geofenceStandby: false,
    trackingError: null,
  });
  rememberWorkSession();
  await configureGeofences([]);
  await startLocationUpdates();
  await setNativeWorkSessionState(true, session.id);
  startFlushTimer(session.id);
}

export async function recoverTrackingNow() {
  if (!recovery) {
    recovery = (async () => {
      await reconcileTracking();
      const runtime = Queue.getRuntime();
      if (!runtime.policyTracking || !runtime.trackingSessionId) return;
      const permissions = await getTrackingPermissions();
      if (!permissions.foreground || !permissions.servicesEnabled) return;

      // App resume is the deterministic recovery point after Android settings,
      // airplane mode, or mobile data changes. Capture one fresh position and
      // bypass upload backoff so the dashboard receives the recovered signal
      // immediately instead of waiting for movement or the next retry window.
      if (!recoveryPosition) recoveryPosition = Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.BestForNavigation,
        // This is a normal user-consented Android deployment. Let the supported
        // platform prompt help restore the location provider when appropriate.
        mayShowUserSettingsDialog: true,
      }).finally(() => { recoveryPosition = null; });
      const location = await withDeadline(recoveryPosition, 12_000, "GPS recovery is taking longer than expected. It will retry automatically.");
      const point = await withDeadline(capturedPositionWithPlace(location, true), 4_000, "Work-area lookup will retry automatically.")
        .catch(() => capturedPosition(location));
      // A checkout or account switch may have completed while GPS was pending.
      const latest = Queue.getRuntime();
      if (!latest.policyTracking || latest.trackingSessionId !== runtime.trackingSessionId) return;
      Queue.enqueue(runtime.trackingSessionId, point);
      setQueueCount();
      await flush(runtime.trackingSessionId, { force: true });
    })().catch((error) => {
      useAppStore.getState().set({
        trackingError: error instanceof Error
          ? `Work-session sync recovery: ${error.message}`
          : "Work-session sync recovery will retry automatically.",
      });
    }).finally(() => {
      recovery = null;
    });
  }
  return recovery;
}

export function startPolicyMonitor() {
  if (monitorTimer) clearInterval(monitorTimer);
  appStateSubscription?.remove();
  networkRecoverySubscription?.();
  networkRecoverySubscription = subscribeNetworkRecovery(
    () => { const state = useAppStore.getState(); return state.authenticated && state.consented; },
    recoverTrackingNow,
  );
  appStateSubscription = AppState.addEventListener("change", (nextState) => {
    if (nextState === "active") void recoverTrackingNow();
  });
  void recoverTrackingNow();
  monitorTimer = setInterval(() => {
    if (AppState.currentState === "active") void recoverTrackingNow();
    else void reconcileTracking();
  }, ENV.POLICY_RECHECK_MS);
}

export async function stopTrackingForLogout() {
  networkRecoverySubscription?.();
  networkRecoverySubscription = null;
  if (monitorTimer) clearInterval(monitorTimer);
  monitorTimer = null;
  appStateSubscription?.remove();
  appStateSubscription = null;
  stopFlushTimer();
  await stopNativeTracking();
  await setNativeWorkSessionState(false, null);
  Queue.setRuntime({ trackingSessionId: null, policyTracking: false });
  useAppStore.getState().set({
    policyTracking: false,
    geofenceStandby: false,
    trackingSession: null,
  });
}

export async function stopTrackingForPendingCheckout() {
  stopFlushTimer();
  await stopNativeTracking();
  await setNativeWorkSessionState(false, null);
  Queue.setRuntime({ trackingSessionId: null, policyTracking: false });
  useAppStore.getState().set({
    attendanceCheckedIn: false,
    pendingCheckout: true,
    policyTracking: false,
    geofenceStandby: false,
    trackingSession: null,
  });
}

async function backgroundWake() {
  await reconcileTracking();
  const runtime = Queue.getRuntime();
  if (runtime.trackingSessionId) await flush(runtime.trackingSessionId);
}

/**
 * Runs when Android's alarm wakes the app during a work session. Unlike the
 * location task it also runs when no position arrives, so the server hears
 * "phone on, Location off" instead of nothing.
 */
async function workSessionPulse() {
  await backgroundWake();
  const { trackingSessionId } = Queue.getRuntime();
  if (!trackingSessionId || Date.now() - lastHealthSentAt < 5_000) return;
  lastHealthSentAt = Date.now();
  await sendDeviceHealth(trackingSessionId);
}

/** No position for this long while checked in means the location service is not delivering. */
const WAKE_SERVICE_SILENT_MS = 90_000;
let wakeInFlight: Promise<void> | null = null;

/**
 * Runs when the server's silent TRACKING_WAKE push arrives: the phone was
 * quiet while checked in. Some phones (vivo, low memory) stop the app in the
 * background; a high-priority push starts it again and briefly allows a
 * foreground service to start, so the registered location request resumes with
 * the process. Record one fresh position and send everything that is waiting.
 */
export function wakeTrackingFromPush(): Promise<void> {
  if (!wakeInFlight) {
    wakeInFlight = (async () => {
      await reconcileTracking();
      const runtime = Queue.getRuntime();
      if (!runtime.policyTracking || !runtime.trackingSessionId) return;
      const permissions = await getTrackingPermissions();
      if (permissions.foreground && permissions.servicesEnabled) {
        const lastCapturedAt = Date.parse(Queue.health(runtime.trackingSessionId).lastCapturedAt ?? "");
        const silent = !Number.isFinite(lastCapturedAt) || Date.now() - lastCapturedAt > WAKE_SERVICE_SILENT_MS;
        if (silent) {
          // The phone had stopped tracking: the setup guide shows again.
          void recordBackgroundStop();
          // Never stop the location request here. A wake nearly always runs in
          // the background, where expo-location refuses to start it again: the
          // stop succeeded, the start failed, and the employee stayed without
          // location until they opened the app (2026-12-23). Keep the request
          // that is registered; restart it only while the app is open.
          if (AppState.currentState === "active") locationFingerprint = "";
          // When the start is refused, the fresh position and upload below still run.
          await startLocationUpdates().catch(() => undefined);
        }
        try {
          const location = await withDeadline(
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }),
            12_000,
            "GPS is taking longer than expected.",
          );
          const latest = Queue.getRuntime();
          if (latest.policyTracking && latest.trackingSessionId === runtime.trackingSessionId) {
            Queue.enqueue(runtime.trackingSessionId, capturedPosition(location));
            setQueueCount();
          }
        } catch {
          // No fix in time: still send what is queued.
        }
      }
      await flush(runtime.trackingSessionId, { force: true });
      lastHealthSentAt = Date.now();
      await sendDeviceHealth(runtime.trackingSessionId);
    })().catch(() => undefined).finally(() => {
      wakeInFlight = null;
    });
  }
  return wakeInFlight;
}

if (Platform.OS === "android") {
  AppRegistry.registerHeadlessTask("HarringtonWorkSessionPulse", () => () => workSessionPulse().catch(() => undefined));
}

async function refreshBackgroundPolicyIfDue() {
  if (Date.now() - lastBackgroundPolicyCheckAt < ENV.POLICY_RECHECK_MS) return;
  lastBackgroundPolicyCheckAt = Date.now();
  await reconcileTracking();
}

type LocationTaskData = { locations?: Location.LocationObject[] };
type GeofenceTaskData = {
  eventType?: Location.GeofencingEventType;
  region?: Location.LocationRegion;
};

async function handleLocationTask(locations: Location.LocationObject[]) {
  // Record first. The periodic policy refresh runs alongside instead of in
  // front of the queue, so a slow server or native call can never stop points
  // from being saved on the device.
  void refreshBackgroundPolicyIfDue().catch(() => undefined);
  const runtime = Queue.getRuntime();
  if (!runtime.policyTracking || !runtime.trackingSessionId) return;

  const validLocations = locations.filter((location) => (
    Number.isFinite(location.coords.latitude) && Number.isFinite(location.coords.longitude)
  ));
  let motionChanged = false;
  for (const location of validLocations) {
    if (motion.observe({
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
      accuracy: location.coords.accuracy ?? 1_000,
      speed: location.coords.speed ?? null,
      timestamp: location.timestamp,
    })) motionChanged = true;
  }
  // Pure computation only: no native call may run inside the location task.
  currentPlan = desiredPlan();
  for (let index = 0; index < validLocations.length; index += 1) {
    const location = validLocations[index];
    if (!location) continue;
    const base = capturedPosition(location);
    const point = { ...base, placeLabel: cachedPlaceLabel(base) };
    Queue.enqueue(runtime.trackingSessionId, point);
    if (index === validLocations.length - 1) refreshPlaceLabelInBackground(base);
  }

  const latest = validLocations.at(-1);
  const policy = useAppStore.getState().policy;
  if (latest && policy) {
    const currentZone = containingGeofence(
      capturedPosition(latest),
      policy.geofences,
    );
    activeGeofenceIdentifier = currentZone?.id ?? null;
    useAppStore.getState().set({ currentZone: currentZone?.name ?? null });
  }
  setQueueCount();
  // Upload in the background, at the plan's pace (each request wakes the mobile
  // radio). Awaiting the network here held the OS location task open for up to
  // several minutes on a slow connection, and Android does not deliver the next
  // location until the previous task has finished. A change of motion uploads
  // at once so the admin sees the employee start or stop moving promptly.
  uploadIfDue(runtime.trackingSessionId, motionChanged);
}

if (!TaskManager.isTaskDefined(LOCATION_TASK_NAME)) {
  TaskManager.defineTask<LocationTaskData>(
    LOCATION_TASK_NAME,
    async ({ data, error }) => {
      if (error) {
        useAppStore.getState().set({
          trackingError: `Location provider error (${error.message}).`,
        });
        return;
      }
      try {
        await handleLocationTask(data?.locations ?? []);
      } catch (taskError) {
        useAppStore.getState().set({
          trackingError:
            taskError instanceof Error
              ? `Location delivery paused: ${taskError.message}`
              : "Location delivery paused after a background error.",
        });
      }
    },
  );
}

if (!TaskManager.isTaskDefined(GEOFENCE_TASK_NAME)) {
  TaskManager.defineTask<GeofenceTaskData>(
    GEOFENCE_TASK_NAME,
    async ({ data, error }) => {
      if (error) {
        useAppStore.getState().set({
          trackingError: `Geofence provider error (${error.message}).`,
        });
        return;
      }
      const regionId = data?.region?.identifier ?? null;
      activeGeofenceIdentifier =
        data?.eventType === Location.GeofencingEventType.Enter
          ? regionId
          : null;
      try {
        await backgroundWake();
      } catch (taskError) {
        useAppStore.getState().set({
          trackingError:
            taskError instanceof Error
              ? `Geofence delivery paused: ${taskError.message}`
              : "Geofence delivery paused after a background error.",
        });
      }
    },
  );
}

export async function configureBackgroundTasks() {
  await initialize();
}
