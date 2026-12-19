import { NativeModules, Platform } from "react-native";
import { create } from "zustand";
import { ENV } from "../config/env";
import type { MobileReleaseDecision } from "./releasePolicy";

// The company distributes the Android app directly, so Google Play never
// updates it. The app fetches the new APK itself: alone on Wi-Fi, on mobile
// data only when the employee asks. Android 12+ can then install it with no
// tap while the phone is idle and the employee is checked out.

export type AppUpdateStatus = {
  state: "NONE" | "WAITING" | "DOWNLOADING" | "READY" | "FAILED";
  progress: number;
  canInstall: boolean;
  checkedIn: boolean;
  error: string | null;
};

type AppUpdateOffer = { version: string; url: string };

type AppUpdateModule = {
  getStatus: () => Promise<AppUpdateStatus>;
  download: (url: string, version: string, allowMobileData: boolean) => Promise<boolean>;
  install: (required: boolean) => Promise<"STARTED" | "CHECKED_IN" | "PERMISSION" | "NOT_READY">;
  openInstallPermission: () => Promise<boolean>;
};

const native = () => (Platform.OS === "android" ? NativeModules.HarringtonAppUpdate as AppUpdateModule | undefined : undefined);

/** Compares dotted versions ("1.10.0" > "1.9.2"). */
export function isNewerVersion(candidate: string, installed: string): boolean {
  const left = candidate.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = installed.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

export function updateOffer(decision: MobileReleaseDecision | null, installed: string = ENV.APP_VERSION): AppUpdateOffer | null {
  const url = decision?.policy.androidApkUrl;
  const version = decision?.policy.currentAppVersion;
  return url?.startsWith("https://") && version && isNewerVersion(version, installed) ? { version, url } : null;
}

/** Builds before 1.5.3 have no updater; they get the same offer through an over-the-air update. */
export const hasNativeUpdater = () => Boolean(native());

export const useAppUpdate = create<{ offer: AppUpdateOffer | null; status: AppUpdateStatus | null }>(() => ({ offer: null, status: null }));

export async function refreshUpdateStatus(): Promise<AppUpdateStatus | null> {
  const status = await native()?.getStatus().catch(() => null) ?? null;
  useAppUpdate.setState({ status });
  return status;
}

export async function downloadUpdate(allowMobileData: boolean) {
  const { offer } = useAppUpdate.getState();
  const module = native();
  if (!offer || !module) return;
  await module.download(offer.url, offer.version, allowMobileData);
  await refreshUpdateStatus();
}

/** Called after every release check; an offline check (null) keeps the last offer. */
export async function syncAppUpdate(decision: MobileReleaseDecision | null) {
  if (!decision || Platform.OS !== "android") return;
  const offer = updateOffer(decision);
  useAppUpdate.setState({ offer });
  if (offer && native()) await downloadUpdate(false).catch(() => undefined);
}

export async function installUpdate(required = false) {
  const result = await native()?.install(required) ?? "NOT_READY";
  if (result === "PERMISSION") await native()?.openInstallPermission();
  await refreshUpdateStatus();
  return result;
}
