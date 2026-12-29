import { sqlModel } from "@/db/sql-model";

export type EnterpriseRoleKey =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "USER"
  | "SALES_USER"
  | "HR"
  | "SALES_MANAGER"
  | "ACCOUNTS"
  | string;

export type LocationSource =
  | "ATTENDANCE_CHECKIN"
  | "ATTENDANCE_CHECKOUT"
  | "VISIT_START"
  | "VISIT_END"
  | "CATALOG_DISTRIBUTED"
  | "FOLLOWUP_LOGGED"
  | "TASK_COMPLETED"
  | "MANUAL_PING"
  | "HEARTBEAT";

export type LocationVerification = "VERIFIED" | "WEAK" | "UNVERIFIED";
export type LocationQuality = "HIGH" | "MEDIUM" | "LOW";

export type GeoPoint = {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: Date;
  placeLabel?: string | null;
  speedMetersPerSecond?: number | null;
  headingDegrees?: number | null;
};

export interface PermissionDefinitionRecord {
  key: string;
  name: string;
  description: string;
  category: string;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface RoleDefinitionRecord {
  key: string;
  name: string;
  description: string;
  permissions: string[];
  dataScope: "SELF" | "TEAM" | "ORGANIZATION";
  isSystem: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DepartmentRecord {
  id: string;
  key: string;
  name: string;
  description: string;
  managerUserId: string | null;
  status: "ACTIVE" | "INACTIVE";
  createdAt: Date;
  updatedAt: Date;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBy: string | null;
  userAgent: string;
  ip: string;
  createdAt: Date;
}

export interface AttendanceSessionRecord {
  id: string;
  employeeId: string;
  date: string;
  checkInTime: Date;
  checkInLocation: GeoPoint;
  checkOutTime: Date | null;
  checkOutLocation: GeoPoint | null;
  status: "OPEN" | "CLOSED";
  closureType?: "MANUAL" | "AUTO_CLOSED" | "DEVICE_SWITCH" | "LOCATION_OFF";
  /** Start of the current stretch in which the phone could not be located. */
  locationOffSince?: Date | null;
  locationOffSeconds?: number;
  locationOffCount?: number;
  workingDurationMinutes: number;
  trackingSessionId: string | null;
  deviceId?: string | null;
  checkInIdempotencyKey?: string | null;
  checkOutIdempotencyKey?: string | null;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface TrackingConsentRecord {
  id: string;
  employeeId: string;
  policyVersion: number;
  status: "ACTIVE" | "REVOKED";
  consentedAt: Date;
  revokedAt: Date | null;
  deviceId: string;
  platform: "android" | "ios" | "unknown";
  foregroundPermission: boolean;
  backgroundPermission: boolean;
  locationServicesEnabled: boolean;
  ip: string;
  userAgent: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface LocationDeviceRecord {
  id: string;
  employeeId: string;
  deviceId: string;
  platform: "android" | "ios" | "unknown";
  appVersion: string;
  buildNumber?: number | null;
  runtimeVersion?: string | null;
  updateId?: string | null;
  updateChannel?: string | null;
  embeddedBundle?: boolean | null;
  manufacturer?: string | null;
  modelName?: string | null;
  osVersion?: string | null;
  foregroundPermission: boolean;
  backgroundPermission: boolean;
  locationServicesEnabled: boolean;
  /** False when Android hides this app's alerts; null for builds before 1.5.5. */
  notificationsEnabled?: boolean | null;
  /** Location-off reminders the phone has shown, and whether the last one has run out. */
  locationOffReminders?: number;
  locationOffExpired?: boolean;
  lastSeenAt: Date;
  lastHealthAt?: Date | null;
  lastCapturedAt?: Date | null;
  lastServerReceiptAt?: Date | null;
  queueDepth?: number;
  oldestQueuedAt?: Date | null;
  serviceRunning?: boolean | null;
  appState?: "active" | "background" | "inactive" | "unknown";
  batteryOptimizationExempt?: boolean | null;
  backgroundRestricted?: boolean | null;
  recoveryPending?: boolean | null;
  androidApiLevel?: number | null;
  lastBootAt?: Date | null;
  lastSequenceNumber?: number | null;
  lastAcknowledgedSequence?: number | null;
  missingSequenceCount?: number;
  recoveryArchiveDepth?: number;
  lastQuality?: LocationQuality | null;
  batteryLevelPercent?: number | null;
  powerSaveMode?: boolean | null;
  networkType?: "unknown" | "none" | "cellular" | "wifi" | "bluetooth" | "ethernet" | "wimax" | "vpn" | "other";
  networkConnected?: boolean | null;
  internetReachable?: boolean | null;
  connectionExpensive?: boolean | null;
  cellularGeneration?: "2g" | "3g" | "4g" | "5g" | null;
  lastSyncState?: "LIVE" | "DELAYED" | "OFFLINE" | "RECOVERING" | "ATTENTION";
  lastSyncReason?: string | null;
  interruptionStartedAt?: Date | null;
  lastRecoveredAt?: Date | null;
  /** Silent wake pushes sent while the phone was quiet (see tracking-watchdog). */
  wakePushAt?: Date | null;
  wakePushWindowStartAt?: Date | null;
  wakePushWindowCount?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export type TrackingIncidentType = "SYNC_INTERRUPTION" | "PERMISSION_REVOKED" | "SERVICE_STOPPED" | "BACKGROUND_RESTRICTED" | "DEVICE_HEALTH_ATTENTION";
export type TrackingIncidentStatus = "OPEN" | "ACKNOWLEDGED" | "RECOVERED";

export interface TrackingIncidentRecord {
  id: string;
  episodeKey: string;
  employeeId: string;
  deviceId: string;
  attendanceSessionId: string | null;
  trackingSessionId: string | null;
  type: TrackingIncidentType;
  severity: "MEDIUM" | "HIGH" | "CRITICAL";
  status: TrackingIncidentStatus;
  reasonCode: string;
  title: string;
  summary: string;
  evidence: Record<string, unknown>;
  startedAt: Date;
  lastObservedAt: Date;
  acknowledgedAt: Date | null;
  acknowledgedBy: string | null;
  acknowledgementNote: string | null;
  escalatedAt: Date | null;
  recoveredAt: Date | null;
  recoveryEvidence: Record<string, unknown> | null;
  occurrenceCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface TrackingSessionRecord {
  id: string;
  employeeId: string;
  attendanceSessionId: string;
  status: "ACTIVE" | "STOPPED";
  startedAt: Date;
  stoppedAt: Date | null;
  intervalSeconds: number;
  minimumMovementMeters: number;
  lastLocation: GeoPoint | null;
  lastReportedLocation: GeoPoint | null;
  lastHeartbeatAt: Date | null;
  lastServerReceiptAt?: Date | null;
  lastSequenceNumber?: number | null;
  contiguousSequenceNumber?: number | null;
  missingSequenceNumbers?: number[];
  lastQuality?: LocationQuality | null;
  lastPersistedAt: Date | null;
  lastPlaceId?: string | null;
  lastZoneId?: string | null;
  lastZoneName?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LocationLogRecord {
  id: string;
  employeeId: string;
  attendanceSessionId: string | null;
  trackingSessionId: string | null;
  visitId: string | null;
  messageId: string | null;
  source: LocationSource;
  latitude: number;
  longitude: number;
  accuracy: number;
  placeId: string | null;
  verification: LocationVerification;
  distanceToClientMeters: number | null;
  positionSource: "gps" | "network" | "unknown";
  reason: string | null;
  foreground: boolean;
  userAgent: string;
  suspicionFlags: string[];
  clientPointId?: string | null;
  receivedAt?: Date;
  speedMetersPerSecond?: number | null;
  headingDegrees?: number | null;
  offlineSync?: boolean;
  quality?: LocationQuality;
  pointAgeSeconds?: number;
  clockSkewSeconds?: number;
  sequenceNumber?: number | null;
  isMocked?: boolean;
  capturedAt: Date;
  createdAt: Date;
}

export interface LocationPlaceRecord {
  id: string;
  geohash: string;
  latitude: number;
  longitude: number;
  placeName: string | null;
  area: string | null;
  city: string | null;
  formatted: string | null;
  provider: "client-confirmed" | "device" | "nominatim" | "google" | "mapbox" | "unresolved";
  resolvedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConversationRecord {
  id: string;
  type: "DIRECT" | "GROUP";
  name: string;
  createdBy: string;
  memberIds: string[];
  adminIds: string[];
  lastMessageAt: Date | null;
  directKey?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConversationMemberRecord {
  id: string;
  conversationId: string;
  userId: string;
  role: "MEMBER" | "ADMIN";
  joinedAt: Date;
  lastReadAt: Date | null;
  muted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: Date;
  source: "MESSAGE";
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  senderId: string;
  kind?: "TEXT" | "CALL";
  text: string;
  replyToMessageId: string | null;
  forwardedFromMessageId: string | null;
  clientMutationId: string | null;
  attachmentIds: string[];
  location: MessageLocation | null;
  call?: {
    callId: string;
    status: "COMPLETED" | "MISSED" | "DECLINED" | "CANCELLED";
    endReason?: string;
    durationSeconds: number;
    participantIds: string[];
    answeredParticipantIds: string[];
    startedAt: Date | null;
    endedAt: Date;
  } | null;
  /** One emoji per person, by user id. */
  reactions?: Record<string, string>;
  editedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AttachmentRecord {
  id: string;
  ownerUserId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  gridFsId: string;
  messageId: string | null;
  createdAt: Date;
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  status: "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE" | "CANCELLED";
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  assignedTo: string[];
  assignedBy: string;
  dueDate: Date | null;
  clientId: string | null;
  visitId: string | null;
  progress: number;
  completionNote: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  actionUrl: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface PushDeviceRecord {
  id: string;
  userId: string;
  deviceId: string;
  expoPushToken: string;
  platform: "android" | "ios";
  appVersion: string;
  buildNumber: number | null;
  /** 1 or higher: the app rings by itself from a silent call message. */
  callAlerts?: number;
  enabled: boolean;
  lastSeenAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface SystemSettingRecord {
  key: string;
  category: string;
  value: unknown;
  description: string;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LeaveRequestRecord {
  id: string;
  userId: string;
  type: "CASUAL" | "SICK" | "ANNUAL" | "UNPAID" | "OTHER";
  startDate: string;
  endDate: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  reviewedBy: string | null;
  reviewNote: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AnnouncementRecord {
  id: string;
  title: string;
  body: string;
  audienceRoles: string[];
  createdBy: string;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  publishedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PerformanceEventKind =
  | "MOBILE_API"
  | "MOBILE_SCREEN"
  | "MOBILE_CRASH"
  | "MAP_FAILURE"
  | "PHOTO_FAILURE"
  | "WEB_CLIENT";

export interface PerformanceEventRecord {
  id: string;
  employeeId: string | null;
  deviceId: string | null;
  kind: PerformanceEventKind;
  name: string;
  durationMs: number | null;
  statusCode: number | null;
  success: boolean;
  appVersion: string | null;
  buildNumber: number | null;
  platform: string;
  detail: string | null;
  metadata: Record<string, unknown>;
  occurredAt: Date;
  createdAt: Date;
  updatedAt: Date;
}


export const PermissionDefinition = sqlModel<PermissionDefinitionRecord>({ name: "PermissionDefinition", key: (row) => row.key, defaults: () => ({ description: "", isSystem: true }) });
export const RoleDefinition = sqlModel<RoleDefinitionRecord>({ name: "RoleDefinition", key: (row) => row.key, defaults: () => ({ description: "", permissions: [], dataScope: "SELF", isSystem: true, active: true }) });
export const Department = sqlModel<DepartmentRecord>({ name: "Department", key: (row) => row.id, unique: [(row) => row.key], defaults: () => ({ description: "", managerUserId: null, status: "ACTIVE" }) });
export const RefreshToken = sqlModel<RefreshTokenRecord>({ name: "RefreshToken", key: (row) => row.id, unique: [(row) => row.tokenHash], timestamps: false, defaults: () => ({ revokedAt: null, replacedBy: null, userAgent: "", ip: "", createdAt: new Date() }) });
export const AttendanceSession = sqlModel<AttendanceSessionRecord>({ name: "AttendanceSession", key: (row) => row.id, unique: [(row) => row.status === "OPEN" ? row.employeeId : null, (row) => row.checkInIdempotencyKey || null, (row) => row.checkOutIdempotencyKey || null], defaults: () => ({ checkOutTime: null, checkOutLocation: null, status: "OPEN", closureType: "MANUAL", workingDurationMinutes: 0, trackingSessionId: null, deviceId: null, checkInIdempotencyKey: null, checkOutIdempotencyKey: null, notes: "" }) });
export const TrackingSession = sqlModel<TrackingSessionRecord>({ name: "TrackingSession", key: (row) => row.id, unique: [(row) => row.status === "ACTIVE" ? row.employeeId : null], defaults: () => ({ status: "ACTIVE", stoppedAt: null, intervalSeconds: 5, minimumMovementMeters: 25, lastLocation: null, lastReportedLocation: null, lastHeartbeatAt: null, lastServerReceiptAt: null, lastSequenceNumber: null, contiguousSequenceNumber: null, missingSequenceNumbers: [], lastQuality: null, lastPersistedAt: null, lastPlaceId: null }) });
export const TrackingConsent = sqlModel<TrackingConsentRecord>({ name: "TrackingConsent", key: (row) => row.id, unique: [(row) => row.status === "ACTIVE" ? `${row.employeeId}:${row.policyVersion}` : null], defaults: () => ({ status: "ACTIVE", revokedAt: null, platform: "unknown", foregroundPermission: false, backgroundPermission: false, locationServicesEnabled: false, ip: "", userAgent: "" }) });
export const LocationDevice = sqlModel<LocationDeviceRecord>({ name: "LocationDevice", key: (row) => row.id, unique: [(row) => row.employeeId && row.deviceId ? `${row.employeeId}:${row.deviceId}` : null], defaults: () => ({ platform: "unknown", appVersion: "", buildNumber: null, runtimeVersion: null, updateId: null, updateChannel: null, embeddedBundle: null, manufacturer: null, modelName: null, osVersion: null, foregroundPermission: false, backgroundPermission: false, locationServicesEnabled: false, lastSeenAt: new Date(), lastHealthAt: null, lastCapturedAt: null, lastServerReceiptAt: null, queueDepth: 0, oldestQueuedAt: null, serviceRunning: null, appState: "unknown", batteryOptimizationExempt: null, backgroundRestricted: null, recoveryPending: null, androidApiLevel: null, lastBootAt: null, lastSequenceNumber: null, lastAcknowledgedSequence: null, missingSequenceCount: 0, recoveryArchiveDepth: 0, lastQuality: null, batteryLevelPercent: null, powerSaveMode: null, networkType: "unknown", networkConnected: null, internetReachable: null, connectionExpensive: null, cellularGeneration: null, lastSyncState: "ATTENTION", lastSyncReason: "Awaiting the first device-health heartbeat", interruptionStartedAt: null, lastRecoveredAt: null }) });
export const TrackingIncident = sqlModel<TrackingIncidentRecord>({ name: "TrackingIncident", key: (row) => row.id, unique: [(row) => row.episodeKey], defaults: () => ({ attendanceSessionId: null, trackingSessionId: null, status: "OPEN", acknowledgedAt: null, acknowledgedBy: null, acknowledgementNote: null, escalatedAt: null, recoveredAt: null, recoveryEvidence: null, occurrenceCount: 1 }) });
export const LocationLog = sqlModel<LocationLogRecord>({
  name: "LocationLog",
  key: (row) => row.id,
  unique: [(row) => row.clientPointId && row.employeeId ? `${row.employeeId}:${row.clientPointId}` : null],
  timestamps: false,
  defaults: () => ({
    attendanceSessionId: null,
    trackingSessionId: null,
    visitId: null,
    messageId: null,
    placeId: null,
    verification: "UNVERIFIED",
    distanceToClientMeters: null,
    positionSource: "unknown",
    reason: null,
    foreground: true,
    userAgent: "",
    suspicionFlags: [],
    clientPointId: null,
    receivedAt: new Date(),
    speedMetersPerSecond: null,
    headingDegrees: null,
    offlineSync: false,
    createdAt: new Date(),
  }),
});
export const LocationPlace = sqlModel<LocationPlaceRecord>({
  name: "LocationPlace",
  key: (row) => row.id,
  unique: [(row) => row.geohash],
  defaults: () => ({ placeName: null, area: null, city: null, formatted: null, provider: "unresolved", resolvedAt: new Date() }),
});
export const Conversation = sqlModel<ConversationRecord>({ name: "Conversation", key: (row) => row.id, unique: [(row) => row.directKey], defaults: () => ({ name: "", memberIds: [], adminIds: [], lastMessageAt: null, isActive: true }) });
export const ConversationMember = sqlModel<ConversationMemberRecord>({ name: "ConversationMember", key: (row) => row.id, unique: [(row) => row.conversationId && row.userId ? `${row.conversationId}:${row.userId}` : null], defaults: () => ({ role: "MEMBER", joinedAt: new Date(), lastReadAt: null, muted: false }) });
export const Message = sqlModel<MessageRecord>({ name: "Message", key: (row) => row.id, unique: [(row) => row.clientMutationId && row.senderId ? `${row.senderId}:${row.clientMutationId}` : null], defaults: () => ({ kind: "TEXT", text: "", replyToMessageId: null, forwardedFromMessageId: null, clientMutationId: null, attachmentIds: [], location: null, call: null, editedAt: null, deletedAt: null }) });
export const Attachment = sqlModel<AttachmentRecord>({ name: "Attachment", key: (row) => row.id, unique: [(row) => row.gridFsId], timestamps: false, defaults: () => ({ messageId: null, createdAt: new Date() }) });
export const Task = sqlModel<TaskRecord>({ name: "Task", key: (row) => row.id, defaults: () => ({ description: "", status: "TODO", priority: "MEDIUM", assignedTo: [], dueDate: null, clientId: null, visitId: null, progress: 0, completionNote: null, completedAt: null }) });
export const Notification = sqlModel<NotificationRecord>({ name: "Notification", key: (row) => row.id, timestamps: false, defaults: () => ({ priority: "MEDIUM", actionUrl: null, entityType: null, entityId: null, readAt: null, createdAt: new Date() }) });
export const PushDevice = sqlModel<PushDeviceRecord>({ name: "PushDevice", key: (row) => row.id, unique: [(row) => row.userId && row.deviceId ? `${row.userId}:${row.deviceId}` : null, (row) => row.expoPushToken], defaults: () => ({ appVersion: "", buildNumber: null, callAlerts: 0, enabled: true, lastSeenAt: new Date() }) });
export const SystemSetting = sqlModel<SystemSettingRecord>({ name: "SystemSetting", key: (row) => row.key, defaults: () => ({ description: "", updatedBy: null }) });
export const LeaveRequest = sqlModel<LeaveRequestRecord>({ name: "LeaveRequest", key: (row) => row.id, defaults: () => ({ status: "PENDING", reviewedBy: null, reviewNote: null, reviewedAt: null }) });
export const Announcement = sqlModel<AnnouncementRecord>({ name: "Announcement", key: (row) => row.id, defaults: () => ({ audienceRoles: [], status: "DRAFT", publishedAt: null, expiresAt: null }) });
export const PerformanceEvent = sqlModel<PerformanceEventRecord>({
  name: "PerformanceEvent",
  key: (row) => row.id,
  defaults: () => ({
    employeeId: null,
    deviceId: null,
    durationMs: null,
    statusCode: null,
    success: true,
    appVersion: null,
    buildNumber: null,
    platform: "unknown",
    detail: null,
    metadata: {},
    occurredAt: new Date(),
  }),
});

export const enterpriseModels = [PermissionDefinition, RoleDefinition, Department, RefreshToken, AttendanceSession, TrackingSession, TrackingConsent, LocationDevice, TrackingIncident, LocationLog, LocationPlace, Conversation, ConversationMember, Message, Attachment, Task, Notification, PushDevice, SystemSetting, LeaveRequest, Announcement, PerformanceEvent];
