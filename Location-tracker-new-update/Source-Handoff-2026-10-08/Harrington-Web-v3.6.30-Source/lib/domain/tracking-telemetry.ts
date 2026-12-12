import type { LocationQuality } from "@/db/models";

type Timestamp = Date | string | number | null | undefined;

const validDate = (value: Timestamp): Date | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

export function assessLocationQuality(input: {
  accuracy: number;
  capturedAt: Timestamp;
  receivedAt?: Timestamp;
  isMocked?: boolean;
}) {
  const receivedAt = validDate(input.receivedAt) ?? new Date();
  const capturedAt = validDate(input.capturedAt) ?? receivedAt;
  const clockSkewSeconds = Math.round((receivedAt.getTime() - capturedAt.getTime()) / 1_000);
  const pointAgeSeconds = Math.max(0, clockSkewSeconds);
  let quality: LocationQuality = "LOW";
  if (!input.isMocked && input.accuracy <= 20 && Math.abs(clockSkewSeconds) <= 30) quality = "HIGH";
  else if (!input.isMocked && input.accuracy <= 50 && Math.abs(clockSkewSeconds) <= 120) quality = "MEDIUM";
  const reasons = [
    input.isMocked ? "MOCK_LOCATION_REPORTED" : null,
    input.accuracy > 50 ? "LOW_HORIZONTAL_ACCURACY" : null,
    pointAgeSeconds > 120 ? "STALE_CAPTURE" : null,
    clockSkewSeconds < -30 ? "DEVICE_CLOCK_AHEAD" : null,
  ].filter((value): value is string => Boolean(value));
  return { quality, pointAgeSeconds, clockSkewSeconds, reasons };
}

export function assessDeviceSync(input: {
  checkedIn: boolean;
  now?: Date;
  lastHealthAt?: Timestamp;
  lastCapturedAt?: Timestamp;
  foregroundPermission?: boolean | null;
  backgroundPermission?: boolean | null;
  locationServicesEnabled?: boolean | null;
  serviceRunning?: boolean | null;
  batteryOptimizationExempt?: boolean | null;
  backgroundRestricted?: boolean | null;
  recoveryPending?: boolean | null;
  queueDepth?: number | null;
}) {
  if (!input.checkedIn) return { state: "CHECKED_OUT" as const, reason: "No active work session", ageSeconds: 0 };
  const now = input.now ?? new Date();
  const healthAt = validDate(input.lastHealthAt);
  const capturedAt = validDate(input.lastCapturedAt);
  const freshest = [healthAt, capturedAt].filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const ageSeconds = freshest ? Math.max(0, Math.floor((now.getTime() - freshest.getTime()) / 1_000)) : Number.POSITIVE_INFINITY;
  if (input.foregroundPermission === false) return { state: "ATTENTION" as const, reason: "Location access is unavailable", ageSeconds };
  if (input.locationServicesEnabled === false) return { state: "ATTENTION" as const, reason: "Android location services are disabled", ageSeconds };
  if (input.backgroundRestricted === true || input.batteryOptimizationExempt === false) return { state: "ATTENTION" as const, reason: "Android background execution is restricted", ageSeconds };
  if (input.serviceRunning === false) return { state: "ATTENTION" as const, reason: "Work-session service is not running", ageSeconds };
  // Phones sample every 10-30 s (GPS while moving, Wi-Fi/cell while still) and
  // upload every 20-30 s, so the newest position is at most ~35 s old. The old
  // 20 s / 60 s limits made healthy phones flicker between "delayed" and "offline".
  if (ageSeconds > 120) return { state: "OFFLINE" as const, reason: "No device-health signal for more than 2 minutes", ageSeconds };
  if (ageSeconds > 45) return { state: "DELAYED" as const, reason: "Device-health signal is delayed", ageSeconds };
  // Phones hold a few points between uploads by design (battery-aware upload
  // pacing). Only a real backlog, i.e. an offline period, counts as recovering.
  if (input.recoveryPending || (input.queueDepth ?? 0) > 6) return { state: "RECOVERING" as const, reason: `${Math.max(0, input.queueDepth ?? 0)} queued update(s) are reconciling`, ageSeconds };
  return { state: "LIVE" as const, reason: "Device health and position delivery are current", ageSeconds };
}
