import { config } from "@/lib/env";
import { assessDeviceSync } from "@/lib/domain/tracking-telemetry";

type Timestamp = Date | string | number | null | undefined;
type CheckState = "PASS" | "WARN" | "FAIL" | "UNKNOWN";

export type DeviceReliabilityCheck = {
  key: string;
  label: string;
  state: CheckState;
  detail: string;
};

export type DeviceReliabilityAssessment = {
  status: "CHECKED_OUT" | "HEALTHY" | "RECOVERING" | "ATTENTION" | "OFFLINE";
  score: number;
  summary: string;
  checkedAt: string;
  minimumBuild: number;
  appUpdateRequired: boolean;
  checks: DeviceReliabilityCheck[];
  recommendations: string[];
};

export type ReliabilityDeviceEvidence = {
  appVersion?: string | null;
  buildNumber?: number | null;
  manufacturer?: string | null;
  modelName?: string | null;
  osVersion?: string | null;
  foregroundPermission?: boolean | null;
  backgroundPermission?: boolean | null;
  locationServicesEnabled?: boolean | null;
  lastHealthAt?: Timestamp;
  lastCapturedAt?: Timestamp;
  lastServerReceiptAt?: Timestamp;
  queueDepth?: number | null;
  oldestQueuedAt?: Timestamp;
  serviceRunning?: boolean | null;
  batteryOptimizationExempt?: boolean | null;
  backgroundRestricted?: boolean | null;
  recoveryPending?: boolean | null;
  powerSaveMode?: boolean | null;
  batteryLevelPercent?: number | null;
  lastQuality?: "HIGH" | "MEDIUM" | "LOW" | null;
};

const check = (key: string, label: string, state: CheckState, detail: string): DeviceReliabilityCheck => ({ key, label, state, detail });

function manufacturerGuidance(manufacturer?: string | null): string {
  const value = manufacturer?.trim().toLowerCase() || "";
  if (value.includes("samsung")) return "Samsung: set Harrington Field to Unrestricted under Battery and device care, and keep Background usage enabled.";
  if (["xiaomi", "redmi", "poco"].some((brand) => value.includes(brand))) return "Xiaomi/Redmi/Poco: enable Autostart and choose No restrictions for Harrington Field battery use.";
  if (["oppo", "realme", "oneplus"].some((brand) => value.includes(brand))) return "Oppo/Realme/OnePlus: allow Auto launch, Secondary launch, and unrestricted background activity.";
  if (value.includes("vivo")) return "Vivo: enable Autostart and High background power consumption for Harrington Field.";
  return "Android: keep background activity unrestricted and exclude Harrington Field from battery optimization.";
}

export function assessDeviceReliability(input: {
  checkedIn: boolean;
  now?: Date;
  device: ReliabilityDeviceEvidence | null | undefined;
}): DeviceReliabilityAssessment {
  const now = input.now ?? new Date();
  const device = input.device;
  if (!input.checkedIn) {
    return {
      status: "CHECKED_OUT",
      score: 100,
      summary: "No active work session",
      checkedAt: now.toISOString(),
      minimumBuild: config.minimumFieldAppBuild,
      appUpdateRequired: false,
      checks: [],
      recommendations: [],
    };
  }
  if (!device) {
    return {
      status: "ATTENTION",
      score: 0,
      summary: "No registered device evidence is available for this active session",
      checkedAt: now.toISOString(),
      minimumBuild: config.minimumFieldAppBuild,
      appUpdateRequired: true,
      checks: [check("device", "Registered device", "FAIL", "The checked-in session is not linked to a reporting device.")],
      recommendations: ["Confirm the assigned company device and sign in again with the required work policy."],
    };
  }

  const sync = assessDeviceSync({
    checkedIn: true,
    now,
    lastHealthAt: device.lastHealthAt ?? device.lastServerReceiptAt,
    lastCapturedAt: device.lastCapturedAt,
    foregroundPermission: device.foregroundPermission,
    backgroundPermission: device.backgroundPermission,
    locationServicesEnabled: device.locationServicesEnabled,
    serviceRunning: device.serviceRunning,
    batteryOptimizationExempt: device.batteryOptimizationExempt,
    backgroundRestricted: device.backgroundRestricted,
    recoveryPending: device.recoveryPending,
    queueDepth: device.queueDepth,
  });
  const appUpdateRequired = (device.buildNumber ?? 0) < config.minimumFieldAppBuild;
  const queueDepth = Math.max(0, device.queueDepth ?? 0);
  const checks: DeviceReliabilityCheck[] = [
    check("delivery", "Server delivery", sync.state === "OFFLINE" ? "FAIL" : sync.state === "DELAYED" ? "WARN" : "PASS", sync.reason),
    check("precise", "Precise access", device.foregroundPermission === true ? "PASS" : device.foregroundPermission === false ? "FAIL" : "UNKNOWN", device.foregroundPermission === true ? "Approved" : "Precise access is not confirmed"),
    check("background", "Background access", device.backgroundPermission === true ? "PASS" : device.backgroundPermission === false ? "WARN" : "UNKNOWN", device.backgroundPermission === true ? "Allow all the time approved" : "Background access is not confirmed"),
    check("positioning", "Device positioning", device.locationServicesEnabled === true ? "PASS" : device.locationServicesEnabled === false ? "FAIL" : "UNKNOWN", device.locationServicesEnabled === true ? "Android positioning is enabled" : "Android positioning is unavailable"),
    check("service", "Work service", device.serviceRunning === true ? "PASS" : device.serviceRunning === false ? "FAIL" : "UNKNOWN", device.serviceRunning === true ? "Foreground service is reporting" : device.serviceRunning === false ? "Foreground service is stopped" : "Service state is not reported by this build"),
    check("battery", "Background readiness", device.backgroundRestricted === true || device.batteryOptimizationExempt === false ? "FAIL" : device.powerSaveMode ? "WARN" : device.batteryOptimizationExempt === true ? "PASS" : "UNKNOWN", device.backgroundRestricted ? "Android has restricted background activity" : device.batteryOptimizationExempt === false ? "Battery optimization is active" : device.powerSaveMode ? "Power saver is active" : device.batteryOptimizationExempt === true ? "Battery optimization exemption is active" : "Battery policy is not reported"),
    check("queue", "Offline queue", queueDepth > 100 ? "FAIL" : queueDepth > 0 ? "WARN" : "PASS", queueDepth ? `${queueDepth} update(s) are waiting to reconcile` : "No pending updates"),
    check("app", "App release", appUpdateRequired ? "FAIL" : "PASS", appUpdateRequired ? `Build ${device.buildNumber ?? "unknown"} is below required build ${config.minimumFieldAppBuild}` : `Build ${device.buildNumber} meets the current minimum`),
    check("quality", "Position confidence", device.lastQuality === "LOW" ? "WARN" : device.lastQuality ? "PASS" : "UNKNOWN", device.lastQuality ? `${device.lastQuality} confidence on the latest accepted point` : "No quality evidence reported yet"),
  ];
  const penalty = checks.reduce((total, item) => total + (item.state === "FAIL" ? 18 : item.state === "WARN" ? 8 : item.state === "UNKNOWN" ? 4 : 0), 0);
  const score = Math.max(0, 100 - penalty);
  const hasFailure = checks.some((item) => item.state === "FAIL");
  const status = sync.state === "OFFLINE"
    ? "OFFLINE"
    : hasFailure
      ? "ATTENTION"
      : sync.state === "RECOVERING" || checks.some((item) => item.state === "WARN")
        ? "RECOVERING"
        : "HEALTHY";
  const recommendations = [
    ...(appUpdateRequired ? [`Install Harrington Field build ${config.minimumFieldAppBuild} or newer before the next work session.`] : []),
    ...(device.backgroundRestricted || device.batteryOptimizationExempt === false ? [manufacturerGuidance(device.manufacturer)] : []),
    ...(queueDepth > 0 ? ["Keep the app and mobile data available until the offline queue reaches zero."] : []),
    ...(device.serviceRunning === false ? ["Reopen Harrington Field; if the service does not recover, sign in again after confirming required access."] : []),
  ];
  return {
    status,
    score,
    summary: status === "HEALTHY" ? "All required device signals are current" : status === "RECOVERING" ? "The device is connected and reconciling warnings" : status === "OFFLINE" ? "The device is not delivering current server evidence" : "One or more required device controls need attention",
    checkedAt: now.toISOString(),
    minimumBuild: config.minimumFieldAppBuild,
    appUpdateRequired,
    checks,
    recommendations,
  };
}
