import { AppState, Platform } from "react-native";
import * as Device from "expo-device";
import * as Updates from "expo-updates";
import NetInfo from "@react-native-community/netinfo";
import { apiJson } from "../api/client";
import { singleFlight } from "../api/singleFlight";
import { DevicePreferences } from "../auth/session";
import { Queue } from "./queue";
import { getAlertStatus, getNativeReliabilityEvidence } from "./nativeReliability";
import { getTrackingPermissions } from "./permissions";

export type DeviceHealthSnapshot = {
  clientReportedAt: string;
  lastCapturedAt: string | null;
  queueDepth: number;
  oldestQueuedAt: string | null;
  serviceRunning: boolean | null;
  appState: "active" | "background" | "inactive" | "unknown";
  batteryOptimizationExempt: boolean | null;
  backgroundRestricted: boolean | null;
  recoveryPending: boolean | null;
  androidApiLevel: number | null;
  lastBootAt: string | null;
  lastSequenceNumber: number | null;
  lastAcknowledgedSequence: number | null;
  missingSequenceCount: number;
  recoveryArchiveDepth: number;
  batteryLevelPercent: number | null;
  powerSaveMode: boolean | null;
  manufacturer: string | null;
  modelName: string | null;
  osVersion: string | null;
  runtimeVersion: string | null;
  updateId: string | null;
  updateChannel: string | null;
  embeddedBundle: boolean | null;
  networkType: string;
  networkConnected: boolean | null;
  internetReachable: boolean | null;
  connectionExpensive: boolean | null;
  cellularGeneration: string | null;
  foregroundPermission: boolean | null;
  backgroundPermission: boolean | null;
  locationServicesEnabled: boolean | null;
  locationOffSince: string | null;
  locationOffReminders: number | null;
  locationOffExpired: boolean | null;
  notificationsEnabled: boolean | null;
};

const isoFromEpoch = (value: number) => value > 0 ? new Date(value).toISOString() : null;

export async function buildDeviceHealthSnapshot(trackingSessionId?: string | null): Promise<DeviceHealthSnapshot> {
  const queue = Queue.health(trackingSessionId ?? undefined);
  const [reliability, network, permissions, alerts] = await Promise.all([
    getNativeReliabilityEvidence(),
    NetInfo.fetch(),
    getTrackingPermissions().catch(() => null),
    getAlertStatus(),
  ]);
  const networkDetails = network.details as { isConnectionExpensive?: boolean; cellularGeneration?: string | null } | null;
  const state = AppState.currentState;
  const appState = state === "active" || state === "background" || state === "inactive" ? state : "unknown";
  return {
    clientReportedAt: new Date().toISOString(),
    lastCapturedAt: queue.lastCapturedAt,
    queueDepth: queue.queueDepth,
    oldestQueuedAt: queue.oldestQueuedAt,
    serviceRunning: Platform.OS === "android"
      ? reliability.locationServiceRunning ?? reliability.workSessionActive
      : reliability.workSessionActive,
    appState,
    batteryOptimizationExempt: Platform.OS === "android" ? reliability.batteryOptimizationExempt : null,
    backgroundRestricted: Platform.OS === "android" ? reliability.backgroundRestricted : null,
    recoveryPending: reliability.recoveryPending,
    androidApiLevel: Platform.OS === "android" ? reliability.androidApiLevel : null,
    lastBootAt: isoFromEpoch(reliability.lastBootAt),
    lastSequenceNumber: queue.lastSequenceNumber,
    lastAcknowledgedSequence: queue.lastAcknowledgedSequence,
    missingSequenceCount: queue.missingSequenceCount,
    recoveryArchiveDepth: queue.recoveryArchiveDepth,
    batteryLevelPercent: reliability.batteryLevelPercent != null && reliability.batteryLevelPercent >= 0 ? reliability.batteryLevelPercent : null,
    powerSaveMode: Platform.OS === "android" ? reliability.powerSaveMode ?? null : null,
    manufacturer: Device.manufacturer ?? null,
    modelName: Device.modelName ?? null,
    osVersion: Device.osVersion ?? null,
    runtimeVersion: Updates.runtimeVersion ?? null,
    updateId: Updates.updateId ?? null,
    updateChannel: Updates.channel ?? null,
    embeddedBundle: Updates.isEmbeddedLaunch ?? null,
    networkType: network.type,
    networkConnected: network.isConnected,
    internetReachable: network.isInternetReachable,
    connectionExpensive: networkDetails?.isConnectionExpensive ?? null,
    cellularGeneration: networkDetails?.cellularGeneration ?? null,
    foregroundPermission: permissions?.foreground ?? null,
    backgroundPermission: permissions?.background ?? null,
    locationServicesEnabled: permissions?.servicesEnabled ?? null,
    locationOffSince: alerts?.locationOffSince ?? null,
    locationOffReminders: alerts?.locationOffReminders ?? null,
    locationOffExpired: alerts?.locationOffExpired ?? null,
    notificationsEnabled: alerts?.notificationsEnabled ?? null,
  };
}

const heartbeat = singleFlight<void>(3 * 60_000);

export function sendDeviceHealth(trackingSessionId: string | null) {
  return heartbeat(async () => {
    const [deviceId, health] = await Promise.all([
      DevicePreferences.getDeviceId(),
      buildDeviceHealthSnapshot(trackingSessionId),
    ]);
    await apiJson("/api/tracking/health", {
      method: "POST",
      body: JSON.stringify({ trackingSessionId, deviceId, health }),
    });
  });
}
