import { api, userFacingError } from "../api/client";
import { ENV } from "../config/env";
import { useAppStore } from "../state/store";
import { DevicePreferences } from "../auth/session";
import { singleFlight } from "../api/singleFlight";
import { Queue } from "./queue";

const FLUSH_MAX_AGE_MS = 3 * 60_000;
const flights = new Map<string, ReturnType<typeof singleFlight<FlushResult>>>();
const backoff = new Map<string, { delayMs: number; nextAttemptAt: number }>();
let cachedDeviceId: string | null = null;

async function stableDeviceId() {
  if (!cachedDeviceId) cachedDeviceId = await DevicePreferences.getDeviceId();
  return cachedDeviceId;
}

export type FlushResult = {
  sent: number;
  remaining: number;
  status: "idle" | "success" | "backoff" | "inactive" | "ended" | "error";
};

type PointDisposition = {
  clientPointId: string;
  reason: string;
  retryable?: boolean;
};

type BatchResponse = {
  acceptedIds?: string[];
  skippedPoints?: PointDisposition[];
  rejectedPoints?: PointDisposition[];
  historicalRecovery?: boolean;
  sequence?: {
    lastAcknowledged: number | null;
    contiguousAcknowledged?: number | null;
    highestReceived?: number | null;
    missing: number[];
    contiguous: boolean;
  };
};

function sessionBackoff(trackingSessionId: string) {
  return backoff.get(trackingSessionId) ?? { delayMs: 0, nextAttemptAt: 0 };
}

function clearSessionBackoff(trackingSessionId: string) {
  backoff.delete(trackingSessionId);
}

function increaseSessionBackoff(trackingSessionId: string) {
  const current = sessionBackoff(trackingSessionId);
  const delayMs = Math.min(current.delayMs === 0 ? 1_000 : current.delayMs * 2, 60_000);
  backoff.set(trackingSessionId, { delayMs, nextAttemptAt: Date.now() + delayMs });
}

async function executeFlush(trackingSessionId: string, force: boolean): Promise<FlushResult> {
  if (force) clearSessionBackoff(trackingSessionId);
  if (Date.now() < sessionBackoff(trackingSessionId).nextAttemptAt) {
    return { sent: 0, remaining: Queue.count(), status: "backoff" };
  }

  let sent = 0;
  let sessionEndedElsewhere = false;
  try {
    for (let requestIndex = 0; requestIndex < 4; requestIndex += 1) {
      const rows = Queue.peek(trackingSessionId, ENV.UPLOAD_BATCH_MAX);
      if (rows.length === 0) break;
      const points = rows.map((row) => ({
        clientPointId: row.clientPointId,
        sequenceNumber: row.sequenceNumber,
        source: "HEARTBEAT" as const,
        location: {
          latitude: row.latitude,
          longitude: row.longitude,
          accuracy: row.accuracy,
          capturedAt: row.capturedAt,
          positionSource: row.positionSource,
          foreground: row.foreground,
          speedMetersPerSecond: row.speedMetersPerSecond,
          headingDegrees: row.headingDegrees,
          placeLabel: row.placeLabel,
          isMocked: row.isMocked,
        },
      }));
      // Full native reliability evidence is reported by the dedicated 30-second
      // health heartbeat. Location batches stay lightweight so the five-second
      // delivery target does not repeatedly query Android services or SecureStore.
      const deviceId = await stableDeviceId();
      const response = await api("/api/locations/batch", {
        method: "POST",
        body: JSON.stringify({ trackingSessionId, deviceId, points }),
      });

      if (response.status === 409) {
        return { sent, remaining: Queue.count(), status: "inactive" };
      }
      if (response.status === 410) {
        Queue.logCompliance("LOCATION_QUEUE_RECONCILIATION_EXPIRED", {
          trackingSessionId,
          queuedPoints: Queue.count(trackingSessionId),
        });
        sent += Queue.deleteTrackingSession(trackingSessionId);
        clearSessionBackoff(trackingSessionId);
        break;
      }
      if (!response.ok) throw new Error(`Batch upload failed (${response.status}).`);

      let result: BatchResponse;
      try {
        result = (await response.json()) as BatchResponse;
      } catch {
        throw new Error("Location server returned an invalid acknowledgement.");
      }
      if (!Array.isArray(result.acceptedIds) || !Array.isArray(result.skippedPoints) || !Array.isArray(result.rejectedPoints)) {
        throw new Error("Location server acknowledgement contract is incomplete.");
      }
      if (result.sequence && !result.sequence.contiguous) {
        Queue.logCompliance("LOCATION_SEQUENCE_GAP_DETECTED", {
          trackingSessionId,
          lastAcknowledged: result.sequence.lastAcknowledged,
          missing: result.sequence.missing.slice(0, 100),
        });
      }

      const resolvedClientIds = new Set<string>([
        ...result.acceptedIds,
        ...result.skippedPoints.map((item) => item.clientPointId),
        ...result.rejectedPoints.filter((item) => item.retryable === false).map((item) => item.clientPointId),
      ]);
      const resolvedRowIds = rows.filter((row) => resolvedClientIds.has(row.clientPointId)).map((row) => row.id);
      Queue.archiveIds(resolvedRowIds);
      sent += resolvedRowIds.length;
      if (result.sequence) {
        const recovered = Queue.applyServerAcknowledgement(trackingSessionId, {
          contiguousAcknowledged: result.sequence.contiguousAcknowledged ?? result.sequence.lastAcknowledged,
          missing: result.sequence.missing,
        });
        if (recovered > 0) {
          Queue.logCompliance("LOCATION_SEQUENCE_RECOVERY_QUEUED", {
            trackingSessionId,
            recovered,
            missing: result.sequence.missing.slice(0, 100),
          });
        }
      }

      const permanentRejected = result.rejectedPoints.filter((item) => item.retryable === false);
      if (permanentRejected.length) {
        Queue.logCompliance("LOCATION_POINTS_REJECTED_PERMANENTLY", {
          trackingSessionId,
          points: permanentRejected,
        });
      }
      const retryableRejected = result.rejectedPoints.filter((item) => item.retryable !== false);
      if (retryableRejected.length || resolvedRowIds.length < rows.length) {
        throw new Error("Some location points were not acknowledged and remain queued.");
      }

      clearSessionBackoff(trackingSessionId);
      // The server stored these points against a closed session: this phone's
      // live session ended elsewhere (another phone checked in, or a web
      // checkout). Tell the tracking service so it stops sharing now.
      if (result.historicalRecovery && Queue.getRuntime().trackingSessionId === trackingSessionId) {
        sessionEndedElsewhere = true;
      }
    }

    const remaining = Queue.count();
    useAppStore.getState().set({
      queueCount: remaining,
      lastSyncAt: sent > 0 ? new Date().toISOString() : undefined,
      trackingError: null,
    });
    return { sent, remaining, status: sessionEndedElsewhere ? "ended" : "success" };
  } catch (error) {
    increaseSessionBackoff(trackingSessionId);
    const message = userFacingError(
      error,
      "The connection is temporarily unavailable. Saved location updates remain secure on this device.",
    );
    useAppStore.getState().set({
      queueCount: Queue.count(),
      trackingError: `${message} Retrying automatically.`,
    });
    return { sent, remaining: Queue.count(), status: "error" };
  }
}

export async function flush(trackingSessionId: string, options: { force?: boolean } = {}) {
  let flight = flights.get(trackingSessionId);
  if (!flight) flights.set(trackingSessionId, flight = singleFlight<FlushResult>(FLUSH_MAX_AGE_MS));
  return flight(() => executeFlush(trackingSessionId, options.force === true));
}
