export type TrackingHealthValue = "checked_out" | "live" | "recovering" | "delayed" | "stale" | "offline" | "permission_denied" | "gps_disabled" | "background_restricted" | "service_stopped" | "attention";

export type LocationEmployee = {
  id: string;
  name: string;
  employeeId: string;
  role: string;
  photoKey: string | null;
  location?: string;
  designation?: string;
  department?: string;
  attendance?: { id: string; status: string; checkInTime: string; workingDurationMinutes: number; locationOffMinutes?: number; locationOffNowMinutes?: number | null } | null;
  trackingHealth?: TrackingHealthValue;
  trackingDiagnostics?: {
    state: string;
    reason: string;
    signalAgeSeconds: number | null;
    capturedAt: string | null;
    receivedAt: string | null;
    quality: "HIGH" | "MEDIUM" | "LOW" | null;
    pointAgeSeconds: number | null;
    sequenceNumber: number | null;
    queueDepth: number;
  };
  deviceReliability?: {
    status: "CHECKED_OUT" | "HEALTHY" | "RECOVERING" | "ATTENTION" | "OFFLINE";
    score: number;
    summary: string;
    checkedAt: string;
    minimumBuild: number;
    appUpdateRequired: boolean;
    checks: Array<{ key: string; label: string; state: "PASS" | "WARN" | "FAIL" | "UNKNOWN"; detail: string }>;
    recommendations: string[];
  };
  device?: {
    platform?: string;
    appVersion?: string;
    buildNumber?: number | null;
    manufacturer?: string | null;
    modelName?: string | null;
    osVersion?: string | null;
    foregroundPermission?: boolean;
    backgroundPermission: boolean;
    locationServicesEnabled: boolean;
    notificationsEnabled?: boolean | null;
    locationOffReminders?: number;
    lastSeenAt: string;
    lastHealthAt?: string | null;
    lastCapturedAt?: string | null;
    lastServerReceiptAt?: string | null;
    queueDepth?: number;
    oldestQueuedAt?: string | null;
    serviceRunning?: boolean | null;
    appState?: string;
    batteryOptimizationExempt?: boolean | null;
    backgroundRestricted?: boolean | null;
    recoveryPending?: boolean | null;
    androidApiLevel?: number | null;
    lastBootAt?: string | null;
    lastRecoveredAt?: string | null;
    batteryLevelPercent?: number | null;
    powerSaveMode?: boolean | null;
  } | null;
  lastLocation?: { id: string; source: string; latitude: number; longitude: number; accuracy: number; capturedAt: string; receivedAt?: string; quality?: "HIGH" | "MEDIUM" | "LOW"; speedMetersPerSecond?: number | null; headingDegrees?: number | null } | null;
  currentZone?: { id: string; name: string } | null;
  currentPlace?: { label: string; address?: string | null; street?: string | null; area?: string | null; city?: string | null; source: string; precise: boolean } | null;
};

export type LocationPoint = { id: string; source: string; latitude: number; longitude: number; accuracy: number; capturedAt: string; receivedAt?: string; attendanceSessionId?: string | null; trackingSessionId?: string | null; verification?: "VERIFIED" | "WEAK" | "UNVERIFIED"; quality?: "HIGH" | "MEDIUM" | "LOW"; pointAgeSeconds?: number; clockSkewSeconds?: number; sequenceNumber?: number | null; offlineSync?: boolean; isMocked?: boolean; suspicionFlags?: string[]; speedMetersPerSecond?: number | null; headingDegrees?: number | null; distanceToClientMeters?: number | null; clientName?: string | null; place?: { placeName?: string | null; formatted?: string | null; area?: string | null } | null; reason?: string | null };
export type LocationHour = { hour: string; checkpoints: LocationPoint[]; places: string[]; summary: { visits: number; verified: number; distanceKm: number }; gap?: { from: string; to: string; hours: number } };
export type LocationDaySummary = { firstCheckIn: string | null; lastCheckOut: string | null; clientsVisited: number; verifiedVisits: number; weakVisits: number; totalDistanceKm: number; unaccountedHours: number };
export type LocationTrackingSession = {
  id: string;
  attendanceSessionId: string;
  trackingSessionId: string | null;
  status: "OPEN" | "CLOSED";
  trackingStatus: "ACTIVE" | "STOPPED";
  date: string;
  checkInTime: string;
  checkOutTime: string | null;
  startedAt: string;
  stoppedAt: string | null;
  closureType: "MANUAL" | "AUTO_CLOSED" | "DEVICE_SWITCH" | "LOCATION_OFF";
  locationOffMinutes?: number;
  workingDurationMinutes: number;
  pointCount: number;
};
export type LocationDwellSegment = { id: string; arrivalAt: string; departureAt: string; durationMinutes: number; latitude: number; longitude: number; radiusMeters: number; sampleCount: number; confidence: "HIGH" | "MEDIUM" | "LOW"; trackingSessionId: string | null };
export type LocationTimelineEntry = { kind: "gap"; key: string; gap: { from: string; to: string; hours: number } } | { kind: "point"; key: string; point: LocationPoint };
export type TrackingIncidentView = {
  id: string;
  employeeId: string;
  deviceId: string;
  type: "SYNC_INTERRUPTION" | "PERMISSION_REVOKED" | "SERVICE_STOPPED" | "BACKGROUND_RESTRICTED" | "DEVICE_HEALTH_ATTENTION";
  severity: "MEDIUM" | "HIGH" | "CRITICAL";
  status: "OPEN" | "ACKNOWLEDGED" | "RECOVERED";
  reasonCode: string;
  title: string;
  summary: string;
  evidence: Record<string, unknown>;
  startedAt: string;
  lastObservedAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  acknowledgementNote: string | null;
  escalatedAt: string | null;
  recoveredAt: string | null;
  recoveryEvidence: Record<string, unknown> | null;
  occurrenceCount: number;
  responseDueAt: string;
  responseMinutes: number;
  overdue: boolean;
  owner: { id: string; name: string; employeeId: string } | null;
  employee: { id: string; name: string; employeeId: string; email: string; photoKey: string | null; designation: string; department: string } | null;
};

export const currentPlaceText = (place?: { label: string; precise: boolean } | null) =>
  place ? (place.precise ? place.label : `Near ${place.label}`) : "Place not resolved";

/**
 * A phone with Location off still reports in, and the server then sends its old
 * position again. Only a newer position proves that the employee is live.
 */
export const isNewerPosition = (next: { capturedAt: string }, current?: { capturedAt: string } | null) =>
  !current || new Date(next.capturedAt).getTime() > new Date(current.capturedAt).getTime();

export const trackingStatusLabel = (value: string | undefined, checkedIn: boolean, offMinutes?: number | null) => {
  if (!checkedIn) return "Checked out";
  if (value === "gps_disabled") return `Checked in · Location is off${offMinutes ? ` · ${offMinutes} min` : ""}`;
  if (value === "permission_denied") return `Checked in · Location not allowed${offMinutes ? ` · ${offMinutes} min` : ""}`;
  return ({
    live: "Live · all signals current",
    recovering: "Checked in · Recovering queued updates",
    delayed: "Checked in · Device signal delayed",
    stale: "Checked in · Position update overdue",
    offline: "Checked in · Device heartbeat offline",
    background_restricted: "Checked in · Background execution restricted",
    service_stopped: "Checked in · Work-session service stopped",
    attention: "Checked in · Device needs attention",
  } as Record<string, string>)[value || ""] || "Checked in · Awaiting first device signal";
};

export const markerInitials = (value: string) => {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return [parts[0], parts.at(-1)].filter((part): part is string => Boolean(part)).map((part) => part[0]?.toUpperCase()).join("") || "TM";
};

export const shortEmployeeName = (value: string) => {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : parts[0] || "Employee";
};
