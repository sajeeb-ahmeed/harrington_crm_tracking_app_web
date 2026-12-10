import { api } from "../api/client";
import { Session } from "../auth/session";
import { Queue } from "./queue";
import { flush } from "./uploader";

let pendingSync: ReturnType<typeof executePendingCheckout> | null = null;
let historicalSync: Promise<void> | null = null;

function recoverHistoricalLocations(employeeId: string) {
  if (historicalSync) return;
  historicalSync = (async () => {
    for (const row of Queue.historicalRecoveries(employeeId)) {
      if ((await Session.getAccount())?.id !== employeeId) return;
      const result = await flush(row.tracking_session_id);
      // 409 for a closed session is permanent (unknown session, or it belongs
      // to another phone). Stop retrying it every minute; log what is dropped.
      if (result?.status === "inactive") {
        const dropped = Queue.deleteTrackingSession(row.tracking_session_id);
        Queue.logCompliance("LOCATION_RECOVERY_REFUSED", { trackingSessionId: row.tracking_session_id, dropped });
      }
      if (!Queue.count(row.tracking_session_id)) Queue.finishHistoricalRecovery(row.tracking_session_id);
    }
  })().catch(() => undefined).finally(() => { historicalSync = null; });
}

export function syncPendingCheckout() {
  if (!pendingSync) {
    pendingSync = executePendingCheckout().finally(() => { pendingSync = null; });
  }
  return pendingSync;
}

async function executePendingCheckout() {
  const account = await Session.getAccount();
  if (!account) return { synced: false, pending: false };
  recoverHistoricalLocations(account.id);
  const pending = Queue.getPendingCheckout(account.id);
  if (!pending) return { synced: true, pending: false };
  try {
    // Closed-session location recovery is supported by the backend. A large
    // GPS backlog must not prevent closing attendance; retain it for recovery.
    const submit = (withDeviceTime: boolean) => api("/api/attendance", {
      method: "POST",
      body: JSON.stringify({
        action: "CHECK_OUT",
        attendanceSessionId: pending.attendanceSessionId,
        deviceId: pending.deviceId,
        idempotencyKey: pending.id,
        ...(withDeviceTime ? { location: pending.location, occurredAt: pending.createdAt } : {}),
      }),
    }, true, {
      retryTransient: true,
      timeoutMs: 20_000,
      retryDelaysMs: [0, 1_000, 2_500, 5_000],
    });
    let response = await submit(true);
    // A 400 means the server rejected the device-clock time or the saved fix
    // (for example a phone whose clock runs ahead). Without this fallback the
    // checkout stayed queued forever and the employee could never check in
    // again. Retry once, letting the server record its own receipt time.
    if (response.status === 400) response = await submit(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: unknown } | null;
      const error = String(body?.error || "");
      if (response.status === 409 && /no open attendance session|already been closed/i.test(error)) {
        if (pending.trackingSessionId) Queue.scheduleHistoricalRecovery(account.id, pending.trackingSessionId);
        Queue.deletePendingCheckout(pending.id);
        recoverHistoricalLocations(account.id);
        return { synced: true, pending: false, resolvedStale: true };
      }
      return { synced: false, pending: true };
    }
    const body = await response.json().catch(() => null);
    // "Already checked out" (closed from another phone, the web, or the
    // day-end job) is a final answer even when the server cannot return that
    // session. Keeping the checkout pending forever blocked every later
    // check-in on this phone.
    const alreadyCheckedOut = body?.alreadyCheckedOut === true
      && (!body.attendance || (body.attendance.id === pending.attendanceSessionId && body.attendance.status === "CLOSED"));
    if (!alreadyCheckedOut && (body?.attendance?.id !== pending.attendanceSessionId || body.attendance.status !== "CLOSED")) {
      return { synced: false, pending: true };
    }
    if (pending.trackingSessionId) Queue.scheduleHistoricalRecovery(account.id, pending.trackingSessionId);
    Queue.deletePendingCheckout(pending.id);
    recoverHistoricalLocations(account.id);
    return { synced: true, pending: false };
  } catch {
    return { synced: false, pending: true };
  }
}
