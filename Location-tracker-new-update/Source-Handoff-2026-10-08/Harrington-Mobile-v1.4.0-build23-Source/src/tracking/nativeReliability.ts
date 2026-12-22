import { AppState, NativeModules, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

export type NativeReliabilityEvidence = {
  batteryOptimizationExempt: boolean;
  backgroundRestricted: boolean;
  workSessionActive: boolean;
  trackingSessionId: string | null;
  recoveryPending: boolean;
  lastBootAt: number;
  lastPackageReplacedAt: number;
  lastRecoverySignalAt: number;
  lastTrackingActivatedAt: number;
  lastTrackingStoppedAt: number;
  lastComplianceIncidentAt: number;
  lastHandledProcessExitAt: number;
  lastComplianceIncidentReason: string | null;
  androidApiLevel: number;
  locationServiceRunning?: boolean;
  batteryLevelPercent?: number;
  powerSaveMode?: boolean;
  lastProcessExit?: {
    reason: number;
    timestamp: number;
    importance: number;
    description: string | null;
    userRequested: boolean;
  };
};

type ReliabilityModule = {
  getReliabilityStatus?: () => Promise<NativeReliabilityEvidence>;
  requestBatteryOptimizationExemption?: () => Promise<boolean>;
  openApplicationSettings?: () => Promise<boolean>;
  setWorkSessionState?: (active: boolean, trackingSessionId: string | null) => Promise<boolean>;
  recordComplianceIncident?: (reason: string) => Promise<boolean>;
  acknowledgeProcessExit?: (timestamp: number) => Promise<boolean>;
  getAlertStatus?: () => Promise<{ notificationsEnabled: boolean; locationOffSince: number; locationOffReminders: number; locationOffExpired: boolean }>;
  openNotificationSettings?: () => Promise<boolean>;
};

const module = () => NativeModules.HarringtonWorkSessionService as ReliabilityModule | undefined;

const supportedFallback = (): NativeReliabilityEvidence => ({
  batteryOptimizationExempt: Platform.OS !== "android",
  backgroundRestricted: false,
  workSessionActive: false,
  trackingSessionId: null,
  recoveryPending: false,
  lastBootAt: 0,
  lastPackageReplacedAt: 0,
  lastRecoverySignalAt: 0,
  lastTrackingActivatedAt: 0,
  lastTrackingStoppedAt: 0,
  lastComplianceIncidentAt: 0,
  lastHandledProcessExitAt: 0,
  lastComplianceIncidentReason: null,
  androidApiLevel: Platform.OS === "android" ? Number(Platform.Version) || 0 : 0,
  locationServiceRunning: false,
  batteryLevelPercent: -1,
  powerSaveMode: false,
});

export async function getNativeReliabilityEvidence(): Promise<NativeReliabilityEvidence> {
  if (Platform.OS !== "android") return supportedFallback();
  try {
    return await module()?.getReliabilityStatus?.() ?? supportedFallback();
  } catch {
    return supportedFallback();
  }
}

export type AlertStatus = {
  notificationsEnabled: boolean;
  locationOffSince: string | null;
  locationOffReminders: number;
  locationOffExpired: boolean;
};

/** Whether Android lets this app show alerts, and how far the Location-off reminders are. Null where the phone cannot say. */
export async function getAlertStatus(): Promise<AlertStatus | null> {
  if (Platform.OS !== "android") return null;
  try {
    const status = await module()?.getAlertStatus?.();
    if (!status) return null;
    return {
      notificationsEnabled: status.notificationsEnabled,
      locationOffSince: status.locationOffSince > 0 ? new Date(status.locationOffSince).toISOString() : null,
      locationOffReminders: status.locationOffReminders ?? 0,
      locationOffExpired: status.locationOffExpired === true,
    };
  } catch {
    return null;
  }
}

export async function openNotificationSettings(): Promise<void> {
  await module()?.openNotificationSettings?.().catch(() => false);
}

let batteryPromptShownAt = 0;
const BATTERY_PROMPT_INTERVAL_MS = 12 * 60 * 60_000;

/**
 * Asks Android to exempt the app from battery optimization. This is a
 * best-effort reliability improvement, never a gate: several OEM builds
 * (Xiaomi/MIUI, Oppo/ColorOS, Vivo, some Samsung profiles) either do not show
 * the system dialog or report "optimized" regardless of the user's choice.
 * Treating it as mandatory signed employees out or blocked check-in on exactly
 * those phones, and the 90-second wait for a settings screen that never opened
 * looked like a frozen app.
 *
 * Resolves to whether the exemption is now active.
 */
/** Opens this app's Android settings page (battery, autostart, permissions). */
export async function openAppSettings(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    await module()?.openApplicationSettings?.();
    return true;
  } catch {
    return false;
  }
}

export async function requestBatteryReliability(options: { prompt?: boolean; force?: boolean } = {}): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  const reliabilityModule = module();
  if (!reliabilityModule?.getReliabilityStatus) return true;

  const status = await getNativeReliabilityEvidence();
  if (status.batteryOptimizationExempt && !status.backgroundRestricted) return true;
  if (options.prompt === false) return false;
  // Do not re-open the system screen on every check-in.
  if (!options.force && Date.now() - batteryPromptShownAt < BATTERY_PROMPT_INTERVAL_MS) return false;
  batteryPromptShownAt = Date.now();

  let leftApplication = false;
  let subscription: { remove: () => void } | null = null;
  const returned = new Promise<void>((resolve) => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const finish = () => {
      timers.forEach(clearTimeout);
      subscription?.remove();
      resolve();
    };
    subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") leftApplication = true;
      if (nextState === "active" && leftApplication) finish();
    });
    // If no settings screen appeared within 3 seconds, the OEM did not support
    // the intent: continue immediately instead of waiting.
    timers.push(setTimeout(() => { if (!leftApplication) finish(); }, 3_000));
    timers.push(setTimeout(finish, 60_000));
  });
  try {
    if (status.backgroundRestricted) {
      await reliabilityModule.openApplicationSettings?.();
    } else {
      await reliabilityModule.requestBatteryOptimizationExemption?.();
    }
  } catch {
    // The system screen is optional; continue without it.
  }
  await returned;
  const updated = await getNativeReliabilityEvidence();
  return updated.batteryOptimizationExempt && !updated.backgroundRestricted;
}

export async function setNativeWorkSessionState(active: boolean, trackingSessionId: string | null) {
  if (Platform.OS !== "android") return;
  try {
    await module()?.setWorkSessionState?.(active, trackingSessionId);
  } catch {
    // TaskManager/SQLite remain authoritative when an obsolete native build is running.
  }
}

export async function recordNativeComplianceIncident(reason: string) {
  if (Platform.OS !== "android") return;
  try {
    await module()?.recordComplianceIncident?.(reason);
  } catch {
    // The encrypted JavaScript evidence queue is the fallback audit source.
  }
}

export async function acknowledgeNativeProcessExit(timestamp: number) {
  if (Platform.OS !== "android") return;
  try {
    await module()?.acknowledgeProcessExit?.(timestamp);
  } catch {
    // The server heartbeat watchdog still records an unreachable-device episode.
  }
}

const BACKGROUND_STOP_KEY = "harrington.reliability.lastStoppedAt.v1";

/** Remembers that the phone had stopped tracking in the background (seen by a server wake). */
export async function recordBackgroundStop(at = Date.now()): Promise<void> {
  await SecureStore.setItemAsync(BACKGROUND_STOP_KEY, String(at)).catch(() => undefined);
}

/**
 * When the phone last stopped the app in the background: a server wake that
 * found tracking stopped, or Android ending the process (memory, battery
 * manager). 0 when never.
 */
export async function lastBackgroundStopAt(evidence?: NativeReliabilityEvidence | null): Promise<number> {
  const stored = Number(await SecureStore.getItemAsync(BACKGROUND_STOP_KEY).catch(() => null)) || 0;
  const exit = evidence?.lastProcessExit;
  // Android ApplicationExitInfo reasons the phone chose, not the employee:
  // 2 killed by signal (OEM battery managers), 3 low memory, 9 excessive
  // resource use, 13 other, 14 frozen. Only exits during a work session count.
  const systemExit = exit && !exit.userRequested && [2, 3, 9, 13, 14].includes(exit.reason)
    && evidence.lastTrackingActivatedAt > 0 && exit.timestamp > evidence.lastTrackingActivatedAt
    ? exit.timestamp
    : 0;
  return Math.max(stored, systemExit);
}
