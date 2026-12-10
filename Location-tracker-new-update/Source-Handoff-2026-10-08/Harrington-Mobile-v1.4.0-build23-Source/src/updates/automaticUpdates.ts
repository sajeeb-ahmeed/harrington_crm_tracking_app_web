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
