import * as Updates from "expo-updates";
import { useAppStore } from "../state/store";

const RETRY_DELAYS_MS = [0, 5_000, 20_000] as const;
const MIN_CHECK_INTERVAL_MS = 15 * 60_000;

let activeCheck: Promise<void> | null = null;
let lastCheckAt = 0;

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

async function checkFetchAndReload() {
  if (__DEV__ || !Updates.isEnabled) return true;

  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await wait(delay);
    try {
      const update = await Updates.checkForUpdateAsync();
      if (!update.isAvailable) return true;

      const fetched = await Updates.fetchUpdateAsync();
      // Download in the background, but never tear down a signed-in employee's
      // navigation, call, or attendance request. Expo applies cached updates at
      // the next cold launch. Only reload an idle, bootstrapped signed-out app.
      const state = useAppStore.getState();
      if (fetched.isNew && state.bootstrapped && !state.authenticated) {
        await Updates.reloadAsync();
      }
      return true;
    } catch {
      // Expo or DNS may be temporarily unavailable during a network handover.
      // Retry silently; the embedded bundle remains available throughout.
    }
  }
  return false;
}

export function applyAvailableUpdate(options: { force?: boolean } = {}) {
  const now = Date.now();
  if (!options.force && now - lastCheckAt < MIN_CHECK_INTERVAL_MS) {
    return Promise.resolve();
  }
  if (activeCheck) return activeCheck;

  activeCheck = checkFetchAndReload()
    .then((completed) => {
      // A failed offline/DNS check must not suppress another attempt when the
      // employee restores connectivity or reopens the app.
      if (completed) lastCheckAt = Date.now();
    })
    .finally(() => {
      activeCheck = null;
    });
  return activeCheck;
}

/* ------------------------------------------------------------------------ */
/* Visible update at app open: a spinner while checking, 0-100% while        */
/* downloading, then the new version starts. Never blocks for long and never */
/* restarts the app during a call or a pending check-out.                    */
/* ------------------------------------------------------------------------ */

export type VisibleUpdatePhase = "idle" | "checking" | "downloading" | "applying";

const VISIBLE_CHECK_TIMEOUT_MS = 4_000;
const VISIBLE_DOWNLOAD_TIMEOUT_MS = 60_000;
const APPLYING_PAUSE_MS = 700;
/** Back from the background after this long: check again, visibly. */
export const VISIBLE_RESUME_AFTER_MS = 15 * 60_000;

let visiblePhase: VisibleUpdatePhase = "idle";
let visibleRun: Promise<void> | null = null;
let callActive = false;
const phaseListeners = new Set<(phase: VisibleUpdatePhase) => void>();

function setVisiblePhase(phase: VisibleUpdatePhase) {
  visiblePhase = phase;
  for (const listener of phaseListeners) listener(phase);
}

export function getVisibleUpdatePhase() {
  return visiblePhase;
}

export function subscribeVisibleUpdatePhase(listener: (phase: VisibleUpdatePhase) => void) {
  phaseListeners.add(listener);
  return () => { phaseListeners.delete(listener); };
}

/** CallProvider reports calls here: the app is never restarted during one. */
export function setUpdateCallActive(active: boolean) {
  callActive = active;
}

function restartIsSafe() {
  const state = useAppStore.getState();
  return !callActive && !state.pendingCheckout && !state.mutationSyncing;
}

function within<T>(promise: Promise<T>, milliseconds: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), milliseconds);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

async function visibleCheckFetchAndReload() {
  if (__DEV__ || !Updates.isEnabled) return;
  // A quiet background check may be running; let it finish first.
  if (activeCheck) await activeCheck.catch(() => undefined);
  setVisiblePhase("checking");
  const check = await within(Updates.checkForUpdateAsync(), VISIBLE_CHECK_TIMEOUT_MS);
  lastCheckAt = Date.now();
  if (!check?.isAvailable) return;
  setVisiblePhase("downloading");
  // On timeout the download keeps going; the update then starts at the next open.
  const fetched = await within(Updates.fetchUpdateAsync(), VISIBLE_DOWNLOAD_TIMEOUT_MS);
  if (!fetched?.isNew || !restartIsSafe()) return;
  setVisiblePhase("applying");
  await wait(APPLYING_PAUSE_MS);
  if (!restartIsSafe()) return;
  await Updates.reloadAsync();
}

/** Shows the update screen while it runs. Safe to call repeatedly. */
export function runVisibleUpdate(): Promise<void> {
  if (!visibleRun) {
    visibleRun = visibleCheckFetchAndReload()
      .catch(() => undefined)
      .finally(() => {
        visibleRun = null;
        setVisiblePhase("idle");
      });
  }
  return visibleRun;
}
