import { randomUUID } from "node:crypto";
import {
  LocationLog,
  LocationPlace,
  TrackingSession,
  type ClientRecord,
  type LocationLogRecord,
  type LocationSource,
  type LocationVerification,
} from "@/db/models";
import { distanceMeters, GeoValidationError, normalizeGeo, type GeoInput } from "@/lib/geo";
import { latestLocationForEmployee } from "@/lib/domain/location-store";
import { DEFAULT_BUSINESS_TIME_ZONE, floorHourInZone, hourLabelInZone } from "@/lib/domain/business-time";
import { assessLocationQuality } from "@/lib/domain/tracking-telemetry";

export const CHECKPOINT_SOURCES: readonly LocationSource[] = [
  "ATTENDANCE_CHECKIN",
  "ATTENDANCE_CHECKOUT",
  "VISIT_START",
  "VISIT_END",
  "CATALOG_DISTRIBUTED",
  "FOLLOWUP_LOGGED",
  "TASK_COMPLETED",
  "MANUAL_PING",
  "HEARTBEAT",
];

export type CheckpointLocationInput = GeoInput & {
  placeLabel?: string | null;
  positionSource?: "gps" | "network" | "unknown";
  foreground?: boolean;
  reason?: string;
  speedMetersPerSecond?: number | null;
  headingDegrees?: number | null;
  isMocked?: boolean;
};

export function classifyCheckpoint(
  accuracyMeters: number,
  distanceToClientMeters: number | null,
  geofenceRadiusMeters = 150,
): LocationVerification {
  if (accuracyMeters > 100) return "UNVERIFIED";
  if (distanceToClientMeters == null) return accuracyMeters <= 50 ? "WEAK" : "UNVERIFIED";
  if (distanceToClientMeters <= geofenceRadiusMeters && accuracyMeters <= 50) return "VERIFIED";
  if (distanceToClientMeters <= geofenceRadiusMeters + accuracyMeters) return "WEAK";
  return "UNVERIFIED";
}

export function assertFreshCheckpoint(capturedAt: Date, now = Date.now()): void {
  if (Math.abs(capturedAt.getTime() - now) > 2 * 60_000) {
    throw new GeoValidationError("Location timestamp must be within two minutes of server time.");
  }
}

export function checkpointReasonRequired(accuracy: number, reason?: string | null): void {
  if (accuracy > 100 && !reason?.trim()) {
    throw new Error("Explain why this business action is being saved with location accuracy above 100 metres.");
  }
}

export async function writeCheckpoint(input: {
  employeeId: string;
  source: LocationSource;
  location: CheckpointLocationInput;
  attendanceSessionId?: string | null;
  trackingSessionId?: string | null;
  visitId?: string | null;
  messageId?: string | null;
  client?: ClientRecord | null;
  userAgent?: string;
  allowHistorical?: boolean;
  /** A newer position is already stored: this one must not become the current place. */
  late?: boolean;
  clientPointId?: string | null;
  offlineSync?: boolean;
  sequenceNumber?: number | null;
  receivedAt?: Date;
}): Promise<LocationLogRecord & { place: Awaited<ReturnType<typeof placeForCheckpoint>> }> {
  if (!CHECKPOINT_SOURCES.includes(input.source)) throw new Error("Unsupported checkpoint source.");
  const geo = normalizeGeo(input.location, input.allowHistorical ? 7 * 24 * 60 * 60_000 : undefined);
  if (!input.allowHistorical) assertFreshCheckpoint(geo.capturedAt);
  if (input.source !== "HEARTBEAT" && input.source !== "MANUAL_PING") checkpointReasonRequired(geo.accuracy, input.location.reason);

  const client = input.client ?? null;
  const hasClientCoordinates = client?.latitude != null && client?.longitude != null;
  const distanceToClientMeters = hasClientCoordinates
    ? Math.round(distanceMeters(geo, { latitude: Number(client!.latitude), longitude: Number(client!.longitude) }))
    : null;
  const verification = classifyCheckpoint(geo.accuracy, distanceToClientMeters, client?.geofenceRadiusMeters ?? 150);
  const place = await placeForCheckpoint(geo, client, distanceToClientMeters, input.location.placeLabel);
  const receivedAt = input.receivedAt ?? new Date();
  const quality = assessLocationQuality({
    accuracy: geo.accuracy,
    capturedAt: geo.capturedAt,
    receivedAt,
    isMocked: input.location.isMocked,
  });
  const suspicionFlags = [
    ...await detectSuspicionFlags(input.employeeId, geo),
    ...quality.reasons,
  ].filter((value, index, values) => values.indexOf(value) === index);

  const checkpoint = await LocationLog.create({
    id: randomUUID(),
    employeeId: input.employeeId,
    attendanceSessionId: input.attendanceSessionId ?? null,
    trackingSessionId: input.trackingSessionId ?? null,
    visitId: input.visitId ?? null,
    messageId: input.messageId ?? null,
    source: input.source,
    ...geo,
    placeId: place?.id ?? null,
    verification,
    distanceToClientMeters,
    positionSource: input.location.positionSource ?? "unknown",
    reason: input.location.reason?.trim().slice(0, 500) || null,
    foreground: input.location.foreground !== false,
    userAgent: String(input.userAgent || "").slice(0, 500),
    suspicionFlags,
    clientPointId: input.clientPointId ?? null,
    receivedAt,
    speedMetersPerSecond: input.location.speedMetersPerSecond ?? null,
    headingDegrees: input.location.headingDegrees ?? null,
    offlineSync: input.offlineSync === true,
    quality: quality.quality,
    pointAgeSeconds: quality.pointAgeSeconds,
    clockSkewSeconds: quality.clockSkewSeconds,
    sequenceNumber: input.sequenceNumber ?? null,
    isMocked: input.location.isMocked === true,
    createdAt: new Date(),
  });
  if (place?.id && input.trackingSessionId && !input.late) {
    await TrackingSession.updateOne(
      { id: input.trackingSessionId, employeeId: input.employeeId },
      { $set: { lastPlaceId: place.id } },
    );
  }
  return { ...checkpoint.toObject(), place };
}

async function placeForCheckpoint(
  geo: { latitude: number; longitude: number },
  client: ClientRecord | null,
  distanceToClientMeters: number | null,
  devicePlaceLabel?: string | null,
) {
  const hash = geohash(geo.latitude, geo.longitude, 9);
  const cached = await LocationPlace.findOne({ geohash: hash }).lean();
  if (cached) return cached;
  const normalizedDeviceLabel = String(devicePlaceLabel || "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (normalizedDeviceLabel) {
    const addressParts = normalizedDeviceLabel.split(",").map((part) => part.trim()).filter(Boolean);
    const streetOrLandmark = addressParts[0] || normalizedDeviceLabel;
    const city = addressParts.length > 1 ? addressParts.at(-1)! : null;
    const area = addressParts.length > 2
      ? addressParts.slice(1, -1).join(", ")
      : addressParts.length === 2
        ? addressParts[0]
        : null;
    const created = await LocationPlace.findOneAndUpdate(
      { geohash: hash },
      { $setOnInsert: {
        id: randomUUID(),
        geohash: hash,
        latitude: geo.latitude,
        longitude: geo.longitude,
        placeName: streetOrLandmark,
        area,
        city,
        formatted: normalizedDeviceLabel,
        provider: "device",
        resolvedAt: new Date(),
      } },
      { upsert: true, new: true },
    );
    return created?.toObject() ?? null;
  }
  if (!client || distanceToClientMeters == null || distanceToClientMeters > (client.geofenceRadiusMeters ?? 150) + 100) return null;
  const created = await LocationPlace.findOneAndUpdate(
    { geohash: hash },
    { $setOnInsert: {
      id: randomUUID(),
      geohash: hash,
      latitude: geo.latitude,
      longitude: geo.longitude,
      placeName: client.businessName,
      area: client.location,
      city: "Dhaka",
      formatted: client.address || `${client.businessName}, ${client.location}`,
      provider: "client-confirmed",
      resolvedAt: new Date(),
    } },
    { upsert: true, new: true },
  );
  return created?.toObject() ?? null;
}

async function detectSuspicionFlags(
  employeeId: string,
  geo: { latitude: number; longitude: number; accuracy: number; capturedAt: Date },
): Promise<string[]> {
  const flags: string[] = [];
  if (geo.accuracy <= 5) flags.push("SUSPICIOUSLY_EXACT_ACCURACY");
  const previous = await latestLocationForEmployee(employeeId);
  if (previous && geo.capturedAt.getTime() > previous.capturedAt.getTime()) {
    const hours = (geo.capturedAt.getTime() - previous.capturedAt.getTime()) / 3_600_000;
    const speedKmh = distanceMeters(previous, geo) / 1000 / hours;
    if (speedKmh > 120) flags.push("IMPLIED_SPEED_OVER_120_KMH");
  }
  return flags;
}

export type HourlyCheckpoint = {
  hour: string;
  checkpoints: Array<LocationLogRecord & { place: { formatted?: string | null; placeName?: string | null } | null; clientName: string | null }>;
  places: string[];
  summary: { visits: number; verified: number; distanceKm: number };
  gap?: { from: string; to: string; hours: number };
};

export function buildHourlyHistory(input: {
  locations: Array<LocationLogRecord & { place?: { formatted?: string | null; placeName?: string | null } | null; clientName?: string | null }>;
  checkIn?: Date | null;
  checkOut?: Date | null;
  attendanceWindows?: Array<{ checkIn: Date; checkOut?: Date | null }>;
  timeZone?: string;
}): {
  hours: HourlyCheckpoint[];
  daySummary: {
    firstCheckIn: string | null;
    lastCheckOut: string | null;
    clientsVisited: number;
    verifiedVisits: number;
    weakVisits: number;
    totalDistanceKm: number;
    unaccountedHours: number;
  };
} {
  const sorted = [...input.locations].sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
  const timeZone = input.timeZone || DEFAULT_BUSINESS_TIME_ZONE;
  const buckets = new Map<string, HourlyCheckpoint>();
  let distance = 0;
  sorted.forEach((point, index) => {
    if (index) distance += distanceMeters(sorted[index - 1], point);
    const hour = hourLabelInZone(point.capturedAt, timeZone);
    const bucket = buckets.get(hour) ?? { hour, checkpoints: [], places: [], summary: { visits: 0, verified: 0, distanceKm: 0 } };
    const place = point.place ?? null;
    const clientName = point.clientName ?? null;
    bucket.checkpoints.push({ ...point, place, clientName });
    const label = String(place?.formatted || place?.placeName || clientName || "").trim();
    if (label && !bucket.places.includes(label)) bucket.places.push(label);
    if (point.source === "VISIT_START") bucket.summary.visits += 1;
    if (point.verification === "VERIFIED") bucket.summary.verified += 1;
    buckets.set(hour, bucket);
  });

  const attendanceWindows = input.attendanceWindows?.length
    ? input.attendanceWindows
    : [{
        checkIn: input.checkIn ?? sorted[0]?.capturedAt ?? new Date(Number.NaN),
        checkOut: input.checkOut ?? sorted.at(-1)?.capturedAt ?? null,
      }];
  let unaccountedHours = 0;
  for (const window of attendanceWindows) {
    const windowStart = window.checkIn;
    const windowEnd = window.checkOut ?? sorted.at(-1)?.capturedAt ?? null;
    if (!windowEnd || Number.isNaN(windowStart.getTime()) || windowEnd.getTime() < windowStart.getTime()) continue;
    const cursor = floorHourInZone(windowStart, timeZone);
    const end = floorHourInZone(windowEnd, timeZone);
    while (cursor.getTime() <= end.getTime()) {
      const hour = hourLabelInZone(cursor, timeZone);
      if (!buckets.has(hour)) {
        buckets.set(hour, { hour, checkpoints: [], places: [], summary: { visits: 0, verified: 0, distanceKm: 0 }, gap: { from: hour, to: addHourLabel(cursor, timeZone), hours: 1 } });
        unaccountedHours += 1;
      }
      cursor.setTime(cursor.getTime() + 3_600_000);
    }
  }

  const visitEnds = sorted.filter((point) => point.source === "VISIT_END");
  return {
    hours: [...buckets.values()].sort((a, b) => a.hour.localeCompare(b.hour)),
    daySummary: {
      firstCheckIn: sorted.find((point) => point.source === "ATTENDANCE_CHECKIN")?.capturedAt.toISOString()
        ?? attendanceWindows.filter((window) => !Number.isNaN(window.checkIn.getTime())).sort((a, b) => a.checkIn.getTime() - b.checkIn.getTime())[0]?.checkIn.toISOString()
        ?? null,
      lastCheckOut: [...sorted].reverse().find((point) => point.source === "ATTENDANCE_CHECKOUT")?.capturedAt.toISOString()
        ?? attendanceWindows.map((window) => window.checkOut).filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0]?.toISOString()
        ?? null,
      clientsVisited: new Set(visitEnds.map((point) => point.visitId).filter(Boolean)).size,
      verifiedVisits: visitEnds.filter((point) => point.verification === "VERIFIED").length,
      weakVisits: visitEnds.filter((point) => point.verification === "WEAK").length,
      totalDistanceKm: Number((distance / 1000).toFixed(1)),
      unaccountedHours,
    },
  };
}

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
export function geohash(latitude: number, longitude: number, precision = 9): string {
  const lat = [-90, 90];
  const lon = [-180, 180];
  let bit = 0;
  let value = 0;
  let even = true;
  let output = "";
  while (output.length < precision) {
    const range = even ? lon : lat;
    const target = even ? longitude : latitude;
    const midpoint = (range[0] + range[1]) / 2;
    if (target >= midpoint) { value = (value << 1) + 1; range[0] = midpoint; }
    else { value <<= 1; range[1] = midpoint; }
    even = !even;
    if (++bit === 5) { output += BASE32[value]; bit = 0; value = 0; }
  }
  return output;
}

function addHourLabel(date: Date, timeZone: string): string {
  return hourLabelInZone(new Date(date.getTime() + 3_600_000), timeZone);
}
