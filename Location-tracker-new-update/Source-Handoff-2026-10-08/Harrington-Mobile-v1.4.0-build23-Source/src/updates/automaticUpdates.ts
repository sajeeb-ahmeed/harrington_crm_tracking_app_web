import * as Updates from "expo-updates";
import { AppState } from "react-native";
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
/** Longest each phase may cover the app, whatever happens underneath. */
export const VISIBLE_PHASE_LIMIT_MS: Record<Exclude<VisibleUpdatePhase, "idle">, number> = {
  checking: 8_000,
  downloading: 65_000,
  applying: 6_000,
};
/** Back from the background after this long: check again, visibly. */
export const VISIBLE_RESUME_AFTER_MS = 15 * 60_000;

let visiblePhase: VisibleUpdatePhase = "idle";
let visiblePhaseSince = 0;
let visibleRun: Promise<VisibleUpdateResult> | null = null;
let visibleRunStartedAt = 0;
let visibleRunId = 0;
let dismissedRunId = -1;
let callActive = false;
const phaseListeners = new Set<() => void>();

function setVisiblePhase(phase: VisibleUpdatePhase, runId: number) {
  // A run that was dismissed or replaced never shows itself again.
  if (runId !== visibleRunId || runId === dismissedRunId) return;
  visiblePhase = phase;
  visiblePhaseSince = Date.now();
  for (const listener of phaseListeners) listener();
}

function hideVisiblePhase() {
  visiblePhase = "idle";
  visiblePhaseSince = Date.now();
  for (const listener of phaseListeners) listener();
}

/** The phase to show now. A phase past its limit counts as over. */
export function getVisibleUpdatePhase(): VisibleUpdatePhase {
  if (visiblePhase === "idle") return "idle";
  if (Date.now() - visiblePhaseSince > VISIBLE_PHASE_LIMIT_MS[visiblePhase]) return "idle";
  return visiblePhase;
}

export function subscribeVisibleUpdatePhase(listener: () => void) {
  phaseListeners.add(listener);
  return () => { phaseListeners.delete(listener); };
}

/** "Continue" on the update screen: hide it now. A download finishes quietly and starts at the next open. */
export function dismissVisibleUpdate() {
  dismissedRunId = visibleRunId;
  hideVisiblePhase();
}

/** CallProvider reports calls here: the app is never restarted during one. */
export function setUpdateCallActive(active: boolean) {
  callActive = active;
}

function restartIsSafe(runId: number) {
  const state = useAppStore.getState();
  return runId === visibleRunId && runId !== dismissedRunId
    && AppState.currentState === "active"
    && !callActive && !state.pendingCheckout && !state.mutationSyncing;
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

/** CURRENT: nothing newer. LATER: a newer update starts at the next open. UNREACHABLE: no answer. */
export type VisibleUpdateResult = "CURRENT" | "LATER" | "UNREACHABLE";

async function visibleCheckFetchAndReload(runId: number): Promise<VisibleUpdateResult> {
  if (__DEV__ || !Updates.isEnabled) return "UNREACHABLE";
  // A quiet background check may be running; wait for it only briefly.
  if (activeCheck) await within(activeCheck, 3_000);
  setVisiblePhase("checking", runId);
  const check = await within(Updates.checkForUpdateAsync(), VISIBLE_CHECK_TIMEOUT_MS);
  lastCheckAt = Date.now();
  if (!check) return "UNREACHABLE";
  if (!check.isAvailable) return "CURRENT";
  setVisiblePhase("downloading", runId);
  // On timeout the download keeps going; the update then starts at the next open.
  const fetched = await within(Updates.fetchUpdateAsync(), VISIBLE_DOWNLOAD_TIMEOUT_MS);
  if (!fetched?.isNew || !restartIsSafe(runId)) return "LATER";
  setVisiblePhase("applying", runId);
  await wait(APPLYING_PAUSE_MS);
  if (!restartIsSafe(runId)) return "LATER";
  await Updates.reloadAsync();
  return "LATER";
}

/** Starts an update that is already downloaded. False during a call or an unfinished check-out. */
export async function startDownloadedUpdate(): Promise<boolean> {
  const state = useAppStore.getState();
  if (callActive || state.pendingCheckout || state.mutationSyncing) return false;
  await Updates.reloadAsync();
  return true;
}

/**
 * Shows the update screen while it runs. Safe to call repeatedly. Runs only
 * while the app is on screen; a run older than its limits is abandoned and a
 * fresh one starts, so the screen can never stay up.
 */
export function runVisibleUpdate(): Promise<VisibleUpdateResult> {
  if (AppState.currentState !== "active") return Promise.resolve("UNREACHABLE");
  const limit = VISIBLE_PHASE_LIMIT_MS.checking + VISIBLE_PHASE_LIMIT_MS.downloading + VISIBLE_PHASE_LIMIT_MS.applying + 3_000;
  if (visibleRun && Date.now() - visibleRunStartedAt < limit) return visibleRun;
  const runId = ++visibleRunId;
  visibleRunStartedAt = Date.now();
  const run = visibleCheckFetchAndReload(runId)
    .catch((): VisibleUpdateResult => "UNREACHABLE")
    .finally(() => {
      if (runId !== visibleRunId) return;
      visibleRun = null;
      hideVisiblePhase();
    });
  visibleRun = run;
  return run;
}
