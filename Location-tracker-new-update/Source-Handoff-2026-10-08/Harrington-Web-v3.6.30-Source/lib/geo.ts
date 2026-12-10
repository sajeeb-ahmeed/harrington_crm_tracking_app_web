import { SystemSetting } from "@/db/models";
import { config } from "@/lib/env";
import { businessDateInZone, DEFAULT_BUSINESS_TIME_ZONE } from "@/lib/domain/business-time";

export const LIVE_LOCATION_INTERVAL_SECONDS = 5;

export type GeoInput = {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt?: string | Date;
  placeLabel?: string | null;
};

/** Validation failure caused by the client payload, reported as HTTP 400 instead of a 500. */
export class GeoValidationError extends Error {
  readonly status = 400;
}

function validatedCoordinates(input: GeoInput) {
  const latitude = Number(input?.latitude);
  const longitude = Number(input?.longitude);
  const accuracy = Number(input?.accuracy ?? 0);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new GeoValidationError("Latitude must be between -90 and 90.");
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new GeoValidationError("Longitude must be between -180 and 180.");
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000) throw new GeoValidationError("Location accuracy is invalid.");
  return { latitude, longitude, accuracy };
}

export function normalizeGeo(input: GeoInput, maximumAgeMs = 24 * 60 * 60_000) {
  const { latitude, longitude, accuracy } = validatedCoordinates(input);
  const capturedAt = input.capturedAt ? new Date(input.capturedAt) : new Date();
  if (Number.isNaN(capturedAt.getTime())) throw new GeoValidationError("Location timestamp is invalid.");
  if (capturedAt.getTime() > Date.now() + 5 * 60_000 || capturedAt.getTime() < Date.now() - maximumAgeMs) {
    throw new GeoValidationError("Location timestamp is outside the accepted time window.");
  }
  return { latitude, longitude, accuracy, capturedAt };
}

/**
 * Live attendance actions (check-in, check-out) are server-authoritative events.
 * Many field handsets run with a manually set or drifting clock, and Android can
 * return a cached fix that is a few minutes old. Rejecting those requests made
 * check-in fail only on some devices, so coordinates are validated strictly but
 * the timestamp is re-anchored to the server event time when it is outside the
 * tolerance window.
 */
export function anchorGeoToEventTime(input: GeoInput, eventTime: Date, toleranceMs = 2 * 60_000) {
  const coordinates = validatedCoordinates(input);
  const reported = input.capturedAt ? new Date(input.capturedAt) : null;
  const reportedMs = reported?.getTime() ?? Number.NaN;
  const withinTolerance = Number.isFinite(reportedMs)
    && Math.abs(reportedMs - eventTime.getTime()) <= toleranceMs
    && reportedMs <= Date.now() + 60_000;
  return {
    ...coordinates,
    capturedAt: withinTolerance ? reported! : new Date(eventTime.getTime()),
    clockAdjusted: !withinTolerance,
  };
}

export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const earthRadius = 6_371_000;
  const radians = (value: number) => value * Math.PI / 180;
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const deltaLat = radians(b.latitude - a.latitude);
  const deltaLon = radians(b.longitude - a.longitude);
  const value = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  return 2 * earthRadius * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function businessDate(date = new Date(), timeZone = DEFAULT_BUSINESS_TIME_ZONE): string {
  return businessDateInZone(date, timeZone);
}

export async function locationSettings(): Promise<{ intervalSeconds: number; minimumMovementMeters: number; retentionDays: number }> {
  const records = await SystemSetting.find({ key: { $in: [
    "location.tracking_interval_seconds",
    "location.minimum_movement_meters",
    "location.retention_days",
  ] } }).lean();
  const values = new Map<string, number>(records.map((item) => [item.key, Number(item.value)] as const));
  return {
    // Five seconds is the operational contract for checked-in devices. Older
    // stored values remain visible in administration data but cannot slow an
    // active tracking session.
    intervalSeconds: LIVE_LOCATION_INTERVAL_SECONDS,
    minimumMovementMeters: values.get("location.minimum_movement_meters") || config.locationMinimumMovementMeters,
    retentionDays: values.get("location.retention_days") || config.locationRetentionDays,
  };
}

export type TrackingMode = "SHIFT_BOUNDED" | "WORK_HOURS_GEOFENCE";
export type WorkHours = { start: string; end: string; days: number[]; timezone: string };
export type Geofence = { id: string; name: string; latitude: number; longitude: number; radiusMeters: number };
export type TrackingConfig = {
  mode: TrackingMode;
  workHours: WorkHours;
  geofences: Geofence[];
  intervalSeconds: number;
  minimumMovementMeters: number;
};

// Sensible defaults so the native client always receives a complete, valid policy
// even before an admin has saved anything. Days are 0=Sunday … 6=Saturday; the
// default working week is Sunday–Thursday to match Asia/Dhaka operations.
export const DEFAULT_WORK_HOURS: WorkHours = { start: "09:00", end: "18:00", days: [0, 1, 2, 3, 4], timezone: "Asia/Dhaka" };

function normalizeWorkHours(raw: unknown): WorkHours {
  const value = (raw && typeof raw === "object") ? raw as Partial<WorkHours> : {};
  const time = (candidate: unknown, fallback: string) =>
    typeof candidate === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(candidate) ? candidate : fallback;
  const days = Array.isArray(value.days)
    ? [...new Set(value.days.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
    : DEFAULT_WORK_HOURS.days;
  return {
    start: time(value.start, DEFAULT_WORK_HOURS.start),
    end: time(value.end, DEFAULT_WORK_HOURS.end),
    days: days.length ? days : DEFAULT_WORK_HOURS.days,
    timezone: typeof value.timezone === "string" && value.timezone.trim() ? value.timezone.trim() : DEFAULT_WORK_HOURS.timezone,
  };
}

function normalizeGeofences(raw: unknown): Geofence[] {
  if (!Array.isArray(raw)) return [];
  const fences: Geofence[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Partial<Geofence>;
    const latitude = Number(item.latitude);
    const longitude = Number(item.longitude);
    const radiusMeters = Number(item.radiusMeters);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) continue;
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) continue;
    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) continue;
    fences.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : String(fences.length + 1),
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 120) : `Zone ${fences.length + 1}`,
      latitude,
      longitude,
      radiusMeters,
    });
  }
  return fences;
}

// Which configured zone a point falls inside. Returns the nearest containing zone
// (a point can sit inside overlapping circles), or null when outside every zone.
export function zoneForPoint(
  point: { latitude: number; longitude: number } | null | undefined,
  geofences: Geofence[],
): Geofence | null {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return null;
  let nearest: Geofence | null = null;
  let nearestDistance = Infinity;
  for (const fence of geofences) {
    const distance = distanceMeters(point, { latitude: fence.latitude, longitude: fence.longitude });
    if (distance <= fence.radiusMeters && distance < nearestDistance) {
      nearest = fence;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export async function trackingConfig(): Promise<TrackingConfig> {
  const base = await locationSettings();
  const records = await SystemSetting.find({ key: { $in: [
    "location.tracking_mode",
    "location.work_hours",
    "location.geofences",
  ] } }).lean();
  const values = new Map<string, unknown>(records.map((item) => [item.key, item.value] as const));
  const rawMode = String(values.get("location.tracking_mode") || "").toUpperCase();
  const mode: TrackingMode = rawMode === "WORK_HOURS_GEOFENCE" ? "WORK_HOURS_GEOFENCE" : "SHIFT_BOUNDED";
  return {
    mode,
    workHours: normalizeWorkHours(values.get("location.work_hours")),
    geofences: normalizeGeofences(values.get("location.geofences")),
    intervalSeconds: base.intervalSeconds,
    minimumMovementMeters: base.minimumMovementMeters,
  };
}
