import { apiJson } from "../api/client";
import type {
  AttendanceState,
  CapturedPosition,
  Geofence,
  TrackingConfig,
  WorkHours,
} from "../types/contracts";

let cachedConfig: TrackingConfig | null = null;

function validConfig(value: unknown): value is TrackingConfig {
  if (!value || typeof value !== "object") return false;
  const config = value as Partial<TrackingConfig>;
  return (config.mode === "SHIFT_BOUNDED" || config.mode === "WORK_HOURS_GEOFENCE")
    && Boolean(config.workHours)
    && Array.isArray(config.geofences)
    && typeof config.intervalSeconds === "number"
    && typeof config.minimumMovementMeters === "number";
}

export async function getConfig() {
  try {
    const data = await apiJson<{ config?: TrackingConfig }>(
      "/api/tracking/config",
    );
    if (!validConfig(data.config)) throw new Error("Tracking policy response is incomplete.");
    cachedConfig = data.config;
    return data.config;
  } catch (error) {
    if (cachedConfig) return cachedConfig;
    throw error;
  }
}

export async function getAttendanceState() {
  const data = await apiJson<AttendanceState>(
    "/api/attendance?page=1&limit=1",
  );
  if (!data || typeof data !== "object" || !data.today || typeof data.generatedAt !== "string") {
    throw new Error("Attendance response is incomplete. Please try again.");
  }
  return {
    generatedAt: data.generatedAt,
    tracking: data.tracking ?? null,
    today: data.today,
  } satisfies AttendanceState;
}

function localClock(workHours: WorkHours, now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: workHours.timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  const hour = part("hour") === "24" ? "00" : part("hour");
  return {
    day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
      part("weekday"),
    ),
    time: `${hour}:${part("minute")}`,
  };
}

export function inWorkHours(workHours: WorkHours, now = new Date()) {
  const local = localClock(workHours, now);
  if (workHours.start <= workHours.end) {
    return workHours.days.includes(local.day) && local.time >= workHours.start && local.time <= workHours.end;
  }
  // An overnight policy such as Monday 22:00–06:00 belongs to Monday until
  // midnight and to the previous enabled day after midnight.
  if (local.time >= workHours.start) return workHours.days.includes(local.day);
  if (local.time <= workHours.end) return workHours.days.includes((local.day + 6) % 7);
  return false;
}

function distanceMeters(
  first: { latitude: number; longitude: number },
  second: { latitude: number; longitude: number },
) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const earthRadius = 6_371_000;
  const latitudeDelta = radians(second.latitude - first.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(a));
}

export function containingGeofence(
  point: Pick<CapturedPosition, "latitude" | "longitude"> | null,
  geofences: Geofence[],
) {
  if (!point) return null;
  return (
    geofences.find(
      (geofence) => distanceMeters(point, geofence) <= geofence.radiusMeters,
    ) ?? null
  );
}

export type PolicyDecision = {
  shouldTrack: boolean;
  geofenceStandby: boolean;
  reason: string;
  currentZone: Geofence | null;
};

export function evaluatePolicy(
  config: TrackingConfig,
  activeSession: boolean,
  point: Pick<CapturedPosition, "latitude" | "longitude"> | null,
  now = new Date(),
): PolicyDecision {
  if (!activeSession) {
    return {
      shouldTrack: false,
      geofenceStandby: false,
      reason: "No active check-in session.",
      currentZone: null,
    };
  }
  const currentZone = containingGeofence(point, config.geofences);
  return {
    // Check-in is the single, auditable collection boundary. A configured
    // work-hours/geofence mode may annotate the current area, but it must not
    // suspend an already active work session while the app is backgrounded.
    shouldTrack: true,
    geofenceStandby: false,
    reason: "Active checked-in work session.",
    currentZone,
  };
}
