import { z } from "zod";
import { dateOnly, optionalTrimmedText, trimmedText } from "@/lib/validation";
import { normalizePhone } from "@/lib/normalize";

const bangladeshPhone = trimmedText("Phone", 40).refine(
  (value) => /^\+8801[3-9]\d{8}$/.test(normalizePhone(value)),
  "Enter a valid Bangladesh mobile number.",
);

export const BUSINESS_TYPES = [
  "Real Estate Developer",
  "Architecture & Design",
  "Interior Design",
  "Construction Contractor",
  "Dealer / Retailer",
  "Hospitality",
  "Corporate / Procurement",
  "Homeowner",
  "Architect",
  "Architecture Firm",
  "Architecture & Interior Design",
  "Interior Designer",
  "Developer",
  "Other",
] as const;

export const ClientCreateBody = z.object({
  businessName: trimmedText("Business name", 200),
  contactName: trimmedText("Client name / contact person", 160),
  email: z.string().trim().toLowerCase().email("Enter a valid email.").max(254),
  phone: bangladeshPhone,
  location: trimmedText("Location", 200),
  address: trimmedText("Address", 500),
  businessType: z.enum(BUSINESS_TYPES),
  clientType: z.enum(["Potential", "Non Potential"]),
  contactDesignation: optionalTrimmedText(120),
  website: optionalTrimmedText(240),
  notes: optionalTrimmedText(1200),
  ownerUserId: z.string().trim().max(100).optional(),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  geofenceRadiusMeters: z.coerce.number().int().min(25).max(2000).optional(),
}).strict();

export const ClientPatchBody = z.object({
  id: trimmedText("Client ID", 100),
  businessName: trimmedText("Business name", 200).optional(),
  contactName: trimmedText("Client name / contact person", 160).optional(),
  email: z.string().trim().toLowerCase().email("Enter a valid email.").max(254).optional(),
  phone: bangladeshPhone.optional(),
  location: trimmedText("Location", 200).optional(),
  address: trimmedText("Address", 500).optional(),
  businessType: z.enum(BUSINESS_TYPES).optional(),
  clientType: z.enum(["Potential", "Non Potential"]).optional(),
  contactDesignation: z.string().trim().max(120).optional(),
  website: z.string().trim().max(240).optional(),
  notes: z.string().trim().max(1200).optional(),
  ownerUserId: z.string().trim().max(100).optional(),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  geofenceRadiusMeters: z.coerce.number().int().min(25).max(2000).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
}).strict();

const checkpointLocation = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  accuracy: z.coerce.number().min(0).max(100000),
  capturedAt: z.string().datetime({ offset: true }),
  placeLabel: z.string().trim().min(1).max(300).nullable().optional(),
  positionSource: z.enum(["gps", "network", "unknown"]).optional(),
  foreground: z.boolean().optional(),
  speedMetersPerSecond: z.coerce.number().min(0).max(200).nullable().optional(),
  headingDegrees: z.coerce.number().min(0).max(360).nullable().optional(),
  isMocked: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
}).strict();

export const DeviceHealthSnapshot = z.object({
  clientReportedAt: z.string().datetime({ offset: true }),
  lastCapturedAt: z.string().datetime({ offset: true }).nullable().optional(),
  queueDepth: z.number().int().min(0).max(1_000_000),
  oldestQueuedAt: z.string().datetime({ offset: true }).nullable().optional(),
  serviceRunning: z.boolean().nullable().optional(),
  appState: z.enum(["active", "background", "inactive", "unknown"]),
  batteryOptimizationExempt: z.boolean().nullable().optional(),
  backgroundRestricted: z.boolean().nullable().optional(),
  recoveryPending: z.boolean().nullable().optional(),
  androidApiLevel: z.number().int().nonnegative().max(1000).nullable().optional(),
  lastBootAt: z.string().datetime({ offset: true }).nullable().optional(),
  lastSequenceNumber: z.number().int().positive().nullable().optional(),
  lastAcknowledgedSequence: z.number().int().nonnegative().nullable().optional(),
  missingSequenceCount: z.number().int().nonnegative().max(5_000).optional(),
  recoveryArchiveDepth: z.number().int().nonnegative().max(1_000_000).optional(),
  batteryLevelPercent: z.number().min(0).max(100).nullable().optional(),
  powerSaveMode: z.boolean().nullable().optional(),
  manufacturer: z.string().trim().max(120).nullable().optional(),
  modelName: z.string().trim().max(160).nullable().optional(),
  osVersion: z.string().trim().max(80).nullable().optional(),
  runtimeVersion: z.string().trim().max(80).nullable().optional(),
  updateId: z.string().uuid().nullable().optional(),
  updateChannel: z.string().trim().max(80).nullable().optional(),
  embeddedBundle: z.boolean().nullable().optional(),
  networkType: z.enum(["unknown", "none", "cellular", "wifi", "bluetooth", "ethernet", "wimax", "vpn", "other"]).optional(),
  networkConnected: z.boolean().nullable().optional(),
  internetReachable: z.boolean().nullable().optional(),
  connectionExpensive: z.boolean().nullable().optional(),
  cellularGeneration: z.enum(["2g", "3g", "4g", "5g"]).nullable().optional(),
  foregroundPermission: z.boolean().nullable().optional(),
  backgroundPermission: z.boolean().nullable().optional(),
  locationServicesEnabled: z.boolean().nullable().optional(),
  locationOffSince: z.string().datetime({ offset: true }).nullable().optional(),
  locationOffReminders: z.number().int().min(0).max(100).nullable().optional(),
  locationOffExpired: z.boolean().nullable().optional(),
  notificationsEnabled: z.boolean().nullable().optional(),
}).strict();

export const DeviceDiagnosticBody = z.object({
  employeeId: z.string().trim().min(1).max(191),
}).strict();

export const TrackingIncidentActionBody = z.object({
  incidentId: z.string().uuid(),
  action: z.literal("ACKNOWLEDGE"),
  note: z.string().trim().min(1).max(500),
}).strict();

export const CheckpointWriteBody = z.object({
  source: z.enum([
    "ATTENDANCE_CHECKIN",
    "ATTENDANCE_CHECKOUT",
    "VISIT_START",
    "VISIT_END",
    "CATALOG_DISTRIBUTED",
    "FOLLOWUP_LOGGED",
    "TASK_COMPLETED",
    "MANUAL_PING",
    "HEARTBEAT",
  ]),
  employeeId: z.string().trim().max(100).optional(),
  visitId: z.string().trim().max(100).nullable().optional(),
  attendanceSessionId: z.string().trim().max(100).nullable().optional(),
  trackingSessionId: z.string().trim().max(100).nullable().optional(),
  location: checkpointLocation,
  setClientCoordinates: z.boolean().optional(),
}).strict();

// Native/background trackers queue points while offline and upload them in one
// request. Only self-generated tracking sources are accepted here; business-event
// checkpoints (visit, catalog, task) must still go through their owning action.
export const CheckpointBatchBody = z.object({
  trackingSessionId: z.string().trim().max(100).nullable().optional(),
  deviceId: z.string().uuid(),
  health: DeviceHealthSnapshot.optional(),
  points: z.array(z.object({
    clientPointId: z.string().uuid(),
    sequenceNumber: z.number().int().positive().max(10_000_000).optional(),
    source: z.enum(["HEARTBEAT", "MANUAL_PING"]).default("HEARTBEAT"),
    location: checkpointLocation,
  })).min(1).max(300),
}).strict();

export const TrackingHealthBody = z.object({
  trackingSessionId: z.string().trim().max(100).nullable().optional(),
  deviceId: z.string().uuid(),
  health: DeviceHealthSnapshot,
}).strict();

export const TrackingConsentBody = z.object({
  action: z.enum(["CONSENT", "PERMISSION_STATUS"]),
  deviceId: z.string().uuid(),
  platform: z.enum(["android", "ios", "unknown"]),
  appVersion: z.string().trim().max(40).default(""),
  buildNumber: z.number().int().positive().max(2147483647).nullable().optional(),
  foregroundPermission: z.boolean(),
  backgroundPermission: z.boolean(),
  locationServicesEnabled: z.boolean(),
  policyVersion: z.number().int().positive().optional(),
  incidentDetectedAt: z.string().datetime().optional(),
  enforcementReason: z.enum(["LOCATION_PERMISSION_REQUIRED", "LOCATION_SERVICE_DISABLED", "APP_PROCESS_STOPPED_DURING_WORK_SESSION"]).optional(),
  reliabilityEvidence: z.object({
    batteryOptimizationExempt: z.boolean(),
    backgroundRestricted: z.boolean(),
    workSessionActive: z.boolean(),
    trackingSessionId: z.string().trim().max(100).nullable(),
    recoveryPending: z.boolean(),
    lastBootAt: z.number().nonnegative(),
    lastPackageReplacedAt: z.number().nonnegative(),
    lastRecoverySignalAt: z.number().nonnegative(),
    lastTrackingActivatedAt: z.number().nonnegative(),
    lastTrackingStoppedAt: z.number().nonnegative(),
    lastComplianceIncidentAt: z.number().nonnegative(),
    lastHandledProcessExitAt: z.number().nonnegative(),
    lastComplianceIncidentReason: z.string().trim().max(120).nullable(),
    androidApiLevel: z.number().int().nonnegative().max(1000),
    locationServiceRunning: z.boolean().optional(),
    batteryLevelPercent: z.number().int().min(-1).max(100).optional(),
    powerSaveMode: z.boolean().optional(),
    lastProcessExit: z.object({
      reason: z.number().int(),
      timestamp: z.number().nonnegative(),
      importance: z.number().int(),
      description: z.string().max(240).nullable(),
      userRequested: z.boolean(),
    }).strict().optional(),
  }).strict().optional(),
}).strict();

// Server-side tracking policy the native/background client reads on start and the
// admin edits once for the whole team (mode, working window, work-zone geofences).
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM (24-hour).");
export const TrackingConfigBody = z.object({
  mode: z.enum(["SHIFT_BOUNDED", "WORK_HOURS_GEOFENCE"]).optional(),
  workHours: z.object({
    start: clockTime,
    end: clockTime,
    days: z.array(z.number().int().min(0).max(6)).max(7), // 0=Sunday … 6=Saturday
    timezone: z.string().trim().min(1).max(64),
  }).strict().optional(),
  geofences: z.array(z.object({
    id: z.string().trim().max(100).optional(),
    name: z.string().trim().min(1).max(120),
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    radiusMeters: z.coerce.number().min(25).max(50000),
  }).strict()).max(50).optional(),
}).strict().refine(
  (value) => value.mode !== undefined || value.workHours !== undefined || value.geofences !== undefined,
  { message: "No tracking configuration changes were supplied." },
);

export const VisitStartBody = z.object({
  clientId: trimmedText("Client", 100),
  userId: z.string().trim().max(100).optional(),
  location: checkpointLocation,
  setClientCoordinates: z.boolean().optional(),
}).strict();

export const CatalogReviewBody = z.object({
  requestId: trimmedText("Request ID", 100),
  action: z.enum(["CONFIRM_DUPLICATE", "REJECT", "REPLACEMENT"]),
  note: optionalTrimmedText(500),
}).strict();

export const CatalogPatchBody = z.object({
  id: trimmedText("Catalog request ID", 100),
  catalogType: z.string().trim().min(1).max(160).optional(),
  purpose: z.string().trim().min(1).max(500).optional(),
  resolutionNote: z.string().trim().max(500).optional(),
}).strict().refine((value) => value.catalogType !== undefined || value.purpose !== undefined || value.resolutionNote !== undefined, {
  message: "No valid changes were supplied.",
});

export const VisitCreateBody = z.object({
  clientId: trimmedText("Client", 100),
  userId: z.string().trim().max(100).optional(),
  visitDate: dateOnly,
  title: optionalTrimmedText(160),
  purpose: trimmedText("Purpose", 500),
  outcome: trimmedText("Outcome", 500),
  products: trimmedText("Products of interest", 1000),
  notes: optionalTrimmedText(2000),
  nextAction: optionalTrimmedText(500),
  followUpDate: z.union([dateOnly, z.literal("")]).optional().default(""),
  location: optionalTrimmedText(300),
  visitedWithCatalog: z.union([z.boolean(), z.string(), z.number()]).optional(),
  catalogAction: z.enum(["NONE", "PRESENTED", "DISTRIBUTED"]).optional(),
  catalogType: optionalTrimmedText(160),
  catalogReceiver: optionalTrimmedText(160),
  catalogDistributionNote: optionalTrimmedText(600),
  checkpoint: checkpointLocation.optional(),
  setClientCoordinates: z.boolean().optional(),
}).strict();

export const VisitPatchBody = z.object({
  id: trimmedText("Visit ID", 100),
  clientId: trimmedText("Client", 100).optional(),
  userId: z.string().trim().max(100).optional(),
  visitDate: dateOnly.optional(),
  title: z.string().trim().max(160).optional(),
  purpose: trimmedText("Purpose", 500).optional(),
  outcome: trimmedText("Outcome", 500).optional(),
  products: trimmedText("Products of interest", 1000).optional(),
  notes: z.string().trim().max(2000).optional(),
  nextAction: z.string().trim().max(500).optional(),
  followUpDate: z.union([dateOnly, z.literal("")]).optional(),
  location: z.string().trim().max(300).optional(),
  visitedWithCatalog: z.union([z.boolean(), z.string(), z.number()]).optional(),
  catalogAction: z.enum(["NONE", "PRESENTED", "DISTRIBUTED"]).optional(),
  catalogType: z.string().trim().max(160).optional(),
  catalogReceiver: z.string().trim().max(160).optional(),
  catalogDistributionNote: z.string().trim().max(600).optional(),
  status: z.enum(["PLANNED", "IN_PROGRESS", "FOLLOW_UP", "COMPLETED", "CANCELLED"]).optional(),
  checkpoint: checkpointLocation.optional(),
  setClientCoordinates: z.boolean().optional(),
}).strict();

export const TaskCreateBody = z.object({
  title: trimmedText("Task title", 200),
  description: optionalTrimmedText(4000),
  assignedTo: z.array(trimmedText("Assignee ID", 100)).max(100).optional(),
  clientId: z.string().trim().max(100).nullable().optional(),
  visitId: z.string().trim().max(100).nullable().optional(),
  dueDate: z.union([z.string().datetime({ offset: true }), dateOnly, z.literal(""), z.null()]).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional().default("MEDIUM"),
}).strict();
