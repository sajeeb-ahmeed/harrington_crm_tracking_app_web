import { AppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { useAppStore } from "../state/store";
import { flushOfflineQueue, OfflineQueue } from "./offlineQueue";

let timer: ReturnType<typeof setInterval> | null = null;
let subscription: ReturnType<typeof AppState.addEventListener> | null = null;
let networkSubscription: (() => void) | null = null;

export async function syncAppMutations() {
  const state = useAppStore.getState();
  if (!state.authenticated || state.mutationSyncing) return;
  state.set({
    mutationQueueCount: OfflineQueue.count(),
    mutationSyncing: true,
    mutationSyncError: null,
  });
  try {
    const result = await flushOfflineQueue();
    useAppStore.getState().set({
      mutationQueueCount: result.remaining,
      mutationSyncing: false,
      lastMutationSyncAt: result.synced > 0 ? new Date().toISOString() : useAppStore.getState().lastMutationSyncAt,
    });
  } catch (error) {
    useAppStore.getState().set({
      mutationQueueCount: OfflineQueue.count(),
      mutationSyncing: false,
      mutationSyncError: error instanceof Error ? error.message : "Updates will retry automatically.",
    });
  }
}

export function startAppMutationMonitor() {
  stopAppMutationMonitor();
  void syncAppMutations();
  timer = setInterval(() => void syncAppMutations(), 15_000);
  subscription = AppState.addEventListener("change", (next) => {
    if (next === "active") void syncAppMutations();
  });
  networkSubscription = NetInfo.addEventListener((network) => {
    if (network.isConnected && network.isInternetReachable !== false) void syncAppMutations();
  });
}

export function stopAppMutationMonitor() {
  if (timer) clearInterval(timer);
  timer = null;
  subscription?.remove();
  subscription = null;
  networkSubscription?.();
  networkSubscription = null;
}
