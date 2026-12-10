import { create } from "zustand";
import type {
  Account,
  TrackingConfig,
  TrackingSession,
  WorkSession,
} from "../types/contracts";

type AppState = {
  bootstrapped: boolean;
  authenticated: boolean;
  account: Account | null;
  consented: boolean;
  trackingSession: TrackingSession | null;
  attendanceCheckedIn: boolean;
  todayWorkingSeconds: number;
  workingSummaryGeneratedAt: string | null;
  checkedInAt: string | null;
  attendanceSessionId: string | null;
  todaySessions: WorkSession[];
  attendanceDeviceId: string | null;
  attendanceRecoveryRequired: boolean;
  pendingCheckout: boolean;
  policy: TrackingConfig | null;
  policyTracking: boolean;
  geofenceStandby: boolean;
  currentZone: string | null;
  currentPlace: string | null;
  queueCount: number;
  mutationQueueCount: number;
  mutationSyncing: boolean;
  mutationSyncError: string | null;
  lastMutationSyncAt: string | null;
  lastSyncAt: string | null;
  trackingError: string | null;
  authNotice: string | null;
  set: (patch: Partial<Omit<AppState, "set">>) => void;
  resetAuth: (notice?: string) => void;
};

export const useAppStore = create<AppState>((set) => ({
  bootstrapped: false,
  authenticated: false,
  account: null,
  consented: false,
  trackingSession: null,
  attendanceCheckedIn: false,
  todayWorkingSeconds: 0,
  workingSummaryGeneratedAt: null,
  checkedInAt: null,
  attendanceSessionId: null,
  todaySessions: [],
  attendanceDeviceId: null,
  attendanceRecoveryRequired: false,
  pendingCheckout: false,
  policy: null,
  policyTracking: false,
  geofenceStandby: false,
  currentZone: null,
  currentPlace: null,
  queueCount: 0,
  mutationQueueCount: 0,
  mutationSyncing: false,
  mutationSyncError: null,
  lastMutationSyncAt: null,
  lastSyncAt: null,
  trackingError: null,
  authNotice: null,
  set,
  resetAuth: (notice) =>
    set({
      authenticated: false,
      account: null,
      consented: false,
      trackingSession: null,
      attendanceCheckedIn: false,
      todayWorkingSeconds: 0,
      workingSummaryGeneratedAt: null,
      checkedInAt: null,
      attendanceSessionId: null,
      todaySessions: [],
      attendanceDeviceId: null,
      attendanceRecoveryRequired: false,
      pendingCheckout: false,
      policy: null,
      policyTracking: false,
      geofenceStandby: false,
      currentZone: null,
      currentPlace: null,
      mutationQueueCount: 0,
      mutationSyncing: false,
      mutationSyncError: null,
      lastMutationSyncAt: null,
      trackingError: null,
      authNotice: notice ?? null,
    }),
}));
