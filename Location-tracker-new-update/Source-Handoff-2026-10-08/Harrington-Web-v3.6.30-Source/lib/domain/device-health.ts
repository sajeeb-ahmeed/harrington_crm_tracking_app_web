import { LocationDevice, TrackingSession, type LocationDeviceRecord } from "@/db/models";
import { assessDeviceSync } from "@/lib/domain/tracking-telemetry";

export type DeviceHealthInput = {
  clientReportedAt: string;
  lastCapturedAt?: string | null;
  queueDepth: number;
  oldestQueuedAt?: string | null;
  serviceRunning?: boolean | null;
  appState: "active" | "background" | "inactive" | "unknown";
  batteryOptimizationExempt?: boolean | null;
  backgroundRestricted?: boolean | null;
  recoveryPending?: boolean | null;
  androidApiLevel?: number | null;
  lastBootAt?: string | null;
  lastSequenceNumber?: number | null;
  lastAcknowledgedSequence?: number | null;
  missingSequenceCount?: number;
  recoveryArchiveDepth?: number;
  batteryLevelPercent?: number | null;
  powerSaveMode?: boolean | null;
  manufacturer?: string | null;
  modelName?: string | null;
  osVersion?: string | null;
  runtimeVersion?: string | null;
  updateId?: string | null;
  updateChannel?: string | null;
  embeddedBundle?: boolean | null;
  networkType?: "unknown" | "none" | "cellular" | "wifi" | "bluetooth" | "ethernet" | "wimax" | "vpn" | "other";
  networkConnected?: boolean | null;
  internetReachable?: boolean | null;
  connectionExpensive?: boolean | null;
  cellularGeneration?: "2g" | "3g" | "4g" | "5g" | null;
  foregroundPermission?: boolean | null;
  backgroundPermission?: boolean | null;
  locationServicesEnabled?: boolean | null;
  locationOffSince?: string | null;
  locationOffReminders?: number | null;
  locationOffExpired?: boolean | null;
  notificationsEnabled?: boolean | null;
};

const asDate = (value?: string | null) => value ? new Date(value) : null;

export async function recordDeviceHealth(input: {
  device: LocationDeviceRecord;
  health: DeviceHealthInput;
  checkedIn: boolean;
  trackingSessionId?: string | null;
  receivedAt?: Date;
}) {
  const receivedAt = input.receivedAt ?? new Date();
  // Builds from 1.5.5 say in every report whether they can be located. Older
  // ones only told the consent route, so fall back to what that stored.
  const access = {
    foregroundPermission: input.health.foregroundPermission ?? input.device.foregroundPermission,
    backgroundPermission: input.health.backgroundPermission ?? input.device.backgroundPermission,
    locationServicesEnabled: input.health.locationServicesEnabled ?? input.device.locationServicesEnabled,
  };
  const assessment = assessDeviceSync({
    checkedIn: input.checkedIn,
    now: receivedAt,
    lastHealthAt: receivedAt,
    lastCapturedAt: input.health.lastCapturedAt,
    ...access,
    serviceRunning: input.health.serviceRunning,
    batteryOptimizationExempt: input.health.batteryOptimizationExempt,
    backgroundRestricted: input.health.backgroundRestricted,
    recoveryPending: input.health.recoveryPending,
    queueDepth: input.health.queueDepth,
  });
  const wasInterrupted = ["DELAYED", "OFFLINE", "ATTENTION"].includes(input.device.lastSyncState || "");
  const isHealthy = assessment.state === "LIVE" || assessment.state === "RECOVERING";
  const set: Partial<LocationDeviceRecord> = {
    ...access,
    notificationsEnabled: input.health.notificationsEnabled ?? input.device.notificationsEnabled ?? null,
    locationOffReminders: input.health.locationOffReminders ?? 0,
    locationOffExpired: input.health.locationOffExpired ?? false,
    lastSeenAt: receivedAt,
    lastHealthAt: receivedAt,
    lastServerReceiptAt: receivedAt,
    lastCapturedAt: asDate(input.health.lastCapturedAt),
    queueDepth: input.health.queueDepth,
    oldestQueuedAt: asDate(input.health.oldestQueuedAt),
    serviceRunning: input.health.serviceRunning ?? null,
    appState: input.health.appState,
    batteryOptimizationExempt: input.health.batteryOptimizationExempt ?? null,
    backgroundRestricted: input.health.backgroundRestricted ?? null,
    recoveryPending: input.health.recoveryPending ?? null,
    androidApiLevel: input.health.androidApiLevel ?? null,
    lastBootAt: asDate(input.health.lastBootAt),
    lastSequenceNumber: input.health.lastSequenceNumber ?? null,
    lastAcknowledgedSequence: input.health.lastAcknowledgedSequence ?? null,
    missingSequenceCount: input.health.missingSequenceCount ?? 0,
    recoveryArchiveDepth: input.health.recoveryArchiveDepth ?? 0,
    batteryLevelPercent: input.health.batteryLevelPercent ?? null,
    powerSaveMode: input.health.powerSaveMode ?? null,
    manufacturer: input.health.manufacturer ?? input.device.manufacturer ?? null,
    modelName: input.health.modelName ?? input.device.modelName ?? null,
    osVersion: input.health.osVersion ?? input.device.osVersion ?? null,
    runtimeVersion: input.health.runtimeVersion ?? input.device.runtimeVersion ?? null,
    updateId: input.health.updateId ?? input.device.updateId ?? null,
    updateChannel: input.health.updateChannel ?? input.device.updateChannel ?? null,
    embeddedBundle: input.health.embeddedBundle ?? input.device.embeddedBundle ?? null,
    networkType: input.health.networkType ?? input.device.networkType ?? "unknown",
    networkConnected: input.health.networkConnected ?? input.device.networkConnected ?? null,
    internetReachable: input.health.internetReachable ?? input.device.internetReachable ?? null,
    connectionExpensive: input.health.connectionExpensive ?? input.device.connectionExpensive ?? null,
    cellularGeneration: input.health.cellularGeneration ?? input.device.cellularGeneration ?? null,
    lastSyncState: assessment.state === "CHECKED_OUT" ? "LIVE" : assessment.state,
    lastSyncReason: assessment.reason,
    interruptionStartedAt: isHealthy ? null : input.device.interruptionStartedAt ?? receivedAt,
    lastRecoveredAt: wasInterrupted && isHealthy ? receivedAt : input.device.lastRecoveredAt ?? null,
  };
  await LocationDevice.updateOne({ id: input.device.id }, { $set: set });
  if (input.trackingSessionId) {
    await TrackingSession.updateOne(
      { id: input.trackingSessionId, employeeId: input.device.employeeId },
      { $set: { lastServerReceiptAt: receivedAt } },
    );
  }
  return { assessment, access, recovered: wasInterrupted && isHealthy, receivedAt };
}
