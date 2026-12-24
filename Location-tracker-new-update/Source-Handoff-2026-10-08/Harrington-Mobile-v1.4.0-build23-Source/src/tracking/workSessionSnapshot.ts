import { useAppStore } from "../state/store";
import { readCache, writeCache } from "../storage/cache";
import type { TrackingSession, WorkSession } from "../types/contracts";
import { Queue } from "./queue";

const CACHE_KEY = "work-session-v1";
/** The server closes every open session at 23:59 Bangladesh time (UTC+6, no daylight saving). */
const WORKDAY_OFFSET_MS = 6 * 60 * 60_000;

export type WorkSessionSnapshot = {
  accountId: string;
  attendanceSessionId: string;
  attendanceDeviceId: string | null;
  checkedInAt: string;
  trackingSession: TrackingSession;
  todayWorkingSeconds: number;
  workingSummaryGeneratedAt: string;
  todaySessions: WorkSession[];
};

const workday = (time: number) => new Date(time + WORKDAY_OFFSET_MS).toISOString().slice(0, 10);

/** A saved session counts only for the same employee, the session still being recorded, and the same workday. */
export function snapshotIsCurrent(
  snapshot: WorkSessionSnapshot | null,
  accountId: string,
  trackingSessionId: string | null,
  now: number,
): snapshot is WorkSessionSnapshot {
  if (!snapshot || !trackingSessionId) return false;
  const checkedInAt = Date.parse(snapshot.checkedInAt);
  return snapshot.accountId === accountId
    && snapshot.trackingSession?.id === trackingSessionId
    && Boolean(snapshot.attendanceSessionId)
    && Number.isFinite(checkedInAt)
    && workday(checkedInAt) === workday(now);
}

/** Saves the checked-in session shown on screen, so the app can show it again without internet. */
export function rememberWorkSession() {
  const state = useAppStore.getState();
  if (!state.account?.id || !state.attendanceCheckedIn || !state.trackingSession || !state.attendanceSessionId || !state.checkedInAt) return;
  // Right after check-in the day summary can still be older than the session.
  const generatedAt = Date.parse(state.workingSummaryGeneratedAt ?? "");
  const summaryIsNewer = Number.isFinite(generatedAt) && generatedAt >= Date.parse(state.checkedInAt);
  const snapshot: WorkSessionSnapshot = {
    accountId: state.account.id,
    attendanceSessionId: state.attendanceSessionId,
    attendanceDeviceId: state.attendanceDeviceId,
    checkedInAt: state.checkedInAt,
    trackingSession: state.trackingSession,
    todayWorkingSeconds: state.todayWorkingSeconds,
    workingSummaryGeneratedAt: summaryIsNewer ? state.workingSummaryGeneratedAt! : state.checkedInAt,
    todaySessions: state.todaySessions,
  };
  try { writeCache(CACHE_KEY, snapshot); } catch { /* The server still has the session. */ }
}

/**
 * The checked-in state to show while the app opens. Without it an employee who
 * opened the app with no internet saw "Ready to check in" and had no way to
 * check out. The server's answer replaces it as soon as it arrives.
 */
export function restoredWorkSession(accountId: string) {
  try {
    // The app was already running in the background: its state is newer.
    if (useAppStore.getState().workingSummaryGeneratedAt) return {};
    const runtime = Queue.getRuntime();
    const snapshot = readCache<WorkSessionSnapshot>(CACHE_KEY);
    if (!snapshotIsCurrent(snapshot, accountId, runtime.trackingSessionId, Date.now())) return {};
    return {
      attendanceCheckedIn: true,
      attendanceSessionId: snapshot.attendanceSessionId,
      attendanceDeviceId: snapshot.attendanceDeviceId,
      checkedInAt: snapshot.checkedInAt,
      trackingSession: snapshot.trackingSession,
      todayWorkingSeconds: snapshot.todayWorkingSeconds,
      workingSummaryGeneratedAt: snapshot.workingSummaryGeneratedAt,
      todaySessions: snapshot.todaySessions,
      policyTracking: runtime.policyTracking,
    };
  } catch {
    return {};
  }
}
