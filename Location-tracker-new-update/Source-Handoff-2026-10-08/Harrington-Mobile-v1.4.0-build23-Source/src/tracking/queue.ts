import { database } from "../storage/database";
import { serverNow } from "../api/clock";
import type { CapturedPosition } from "../types/contracts";
import * as Crypto from "expo-crypto";

export type PendingPoint = {
  id: number;
  clientPointId: string;
  trackingSessionId: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: string;
  positionSource: "gps" | "network";
  foreground: boolean;
  speedMetersPerSecond: number | null;
  headingDegrees: number | null;
  placeLabel: string | null;
  sequenceNumber: number;
  isMocked: boolean;
};

export type TrackingRuntime = {
  trackingSessionId: string | null;
  policyTracking: boolean;
};

type PendingRow = {
  id: number;
  client_point_id: string | null;
  tracking_session_id: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  captured_at: string;
  position_source: "gps" | "network";
  foreground: number;
  speed_mps: number | null;
  heading_degrees: number | null;
  place_label: string | null;
  sequence_no: number | null;
  is_mocked: number;
};

const toPoint = (row: PendingRow): PendingPoint => ({
  id: row.id,
  clientPointId: row.client_point_id || `legacy-${row.id}-${row.captured_at}`,
  trackingSessionId: row.tracking_session_id,
  latitude: row.latitude,
  longitude: row.longitude,
  accuracy: row.accuracy,
  capturedAt: row.captured_at,
  positionSource: row.position_source,
  foreground: row.foreground === 1,
  speedMetersPerSecond: row.speed_mps,
  headingDegrees: row.heading_degrees,
  placeLabel: row.place_label,
  sequenceNumber: row.sequence_no ?? row.id,
  isMocked: row.is_mocked === 1,
});

export type PendingCheckout = {
  id: string;
  employeeId: string;
  attendanceSessionId: string;
  trackingSessionId: string | null;
  deviceId: string;
  location: CapturedPosition | null;
  createdAt: string;
};

export const Queue = {
  scheduleHistoricalRecovery(employeeId: string, trackingSessionId: string) {
    database.runSync("INSERT OR IGNORE INTO location_recovery_sessions (tracking_session_id, employee_id) VALUES (?, ?)", trackingSessionId, employeeId);
  },
  /** Tracking sessions that still have unsent points on this phone. */
  pendingSessionIds() {
    return database.getAllSync<{ tracking_session_id: string }>("SELECT DISTINCT tracking_session_id FROM pending_points LIMIT 20").map((row) => row.tracking_session_id);
  },
  historicalRecoveries(employeeId: string) {
    return database.getAllSync<{ tracking_session_id: string }>("SELECT tracking_session_id FROM location_recovery_sessions WHERE employee_id = ? LIMIT 4", employeeId);
  },
  finishHistoricalRecovery(trackingSessionId: string) {
    database.runSync("DELETE FROM location_recovery_sessions WHERE tracking_session_id = ?", trackingSessionId);
  },
  enqueue(trackingSessionId: string, point: CapturedPosition) {
    database.runSync(
      `INSERT INTO tracking_sequence (tracking_session_id, next_sequence)
       VALUES (?, 2)
       ON CONFLICT(tracking_session_id) DO UPDATE SET next_sequence = next_sequence + 1`,
      trackingSessionId,
    );
    const sequence = Math.max(1, (database.getFirstSync<{ next_sequence: number }>(
      "SELECT next_sequence FROM tracking_sequence WHERE tracking_session_id = ?",
      trackingSessionId,
    )?.next_sequence ?? 2) - 1);
    database.runSync(
      `INSERT INTO pending_points
        (client_point_id, tracking_session_id, latitude, longitude, accuracy, captured_at,
         position_source, foreground, speed_mps, heading_degrees, place_label, sequence_no, is_mocked, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      Crypto.randomUUID(),
      trackingSessionId,
      point.latitude,
      point.longitude,
      point.accuracy,
      point.capturedAt,
      point.positionSource,
      point.foreground ? 1 : 0,
      point.speedMetersPerSecond ?? null,
      point.headingDegrees ?? null,
      point.placeLabel ?? null,
      sequence,
      point.isMocked ? 1 : 0,
      new Date().toISOString(),
    );
    database.runSync(
      `UPDATE tracking_runtime SET last_captured_at = ?, last_sequence_number = ?, updated_at = ?
       WHERE singleton_id = 1 AND tracking_session_id = ?`,
      point.capturedAt,
      sequence,
      new Date().toISOString(),
      trackingSessionId,
    );
    return sequence;
  },

  peek(trackingSessionId: string, limit: number): PendingPoint[] {
    return database
      .getAllSync<PendingRow>(
        `SELECT id, client_point_id, tracking_session_id, latitude, longitude, accuracy,
                captured_at, position_source, foreground, speed_mps, heading_degrees, place_label, sequence_no, is_mocked
         FROM pending_points
         WHERE tracking_session_id = ?
         ORDER BY captured_at ASC, id ASC
         LIMIT ?`,
        trackingSessionId,
        limit,
      )
      .map(toPoint);
  },

  deleteIds(ids: number[]) {
    if (ids.length === 0) return;
    const placeholders = ids.map(() => "?").join(",");
    database.runSync(
      `DELETE FROM pending_points WHERE id IN (${placeholders})`,
      ...ids,
    );
  },

  archiveIds(ids: number[]) {
    if (ids.length === 0) return;
    const placeholders = ids.map(() => "?").join(",");
    const acknowledgedAt = new Date().toISOString();
    database.withTransactionSync(() => {
      database.runSync(
        `INSERT OR REPLACE INTO delivered_points
          (client_point_id, tracking_session_id, latitude, longitude, accuracy, captured_at,
           position_source, foreground, speed_mps, heading_degrees, place_label, sequence_no,
           is_mocked, acknowledged_at)
         SELECT client_point_id, tracking_session_id, latitude, longitude, accuracy, captured_at,
                position_source, foreground, speed_mps, heading_degrees, place_label,
                COALESCE(sequence_no, id), is_mocked, ?
         FROM pending_points WHERE id IN (${placeholders})`,
        acknowledgedAt,
        ...ids,
      );
      database.runSync(`DELETE FROM pending_points WHERE id IN (${placeholders})`, ...ids);
    });
  },

  applyServerAcknowledgement(
    trackingSessionId: string,
    acknowledgement: { contiguousAcknowledged: number | null; missing: number[] },
  ) {
    const missing = [...new Set(acknowledgement.missing.filter((value) => Number.isInteger(value) && value > 0))]
      .sort((left, right) => left - right)
      .slice(0, 1_000);
    let recovered = 0;
    database.withTransactionSync(() => {
      for (const sequence of missing) {
        const alreadyPending = database.getFirstSync<{ present: number }>(
          "SELECT 1 AS present FROM pending_points WHERE tracking_session_id = ? AND sequence_no = ? LIMIT 1",
          trackingSessionId,
          sequence,
        );
        if (alreadyPending) continue;
        const result = database.runSync(
          `INSERT INTO pending_points
            (client_point_id, tracking_session_id, latitude, longitude, accuracy, captured_at,
             position_source, foreground, speed_mps, heading_degrees, place_label, sequence_no,
             is_mocked, created_at)
           SELECT client_point_id, tracking_session_id, latitude, longitude, accuracy, captured_at,
                  position_source, foreground, speed_mps, heading_degrees, place_label, sequence_no,
                  is_mocked, ?
           FROM delivered_points WHERE tracking_session_id = ? AND sequence_no = ?`,
          new Date().toISOString(),
          trackingSessionId,
          sequence,
        );
        recovered += result.changes;
      }
      if (acknowledgement.contiguousAcknowledged != null) {
        database.runSync(
          "DELETE FROM delivered_points WHERE tracking_session_id = ? AND sequence_no <= ?",
          trackingSessionId,
          acknowledgement.contiguousAcknowledged,
        );
      }
      database.runSync(
        `UPDATE tracking_runtime SET last_ack_sequence = ?, missing_sequence_count = ?, updated_at = ?
         WHERE singleton_id = 1 AND tracking_session_id = ?`,
        acknowledgement.contiguousAcknowledged,
        missing.length,
        new Date().toISOString(),
        trackingSessionId,
      );
      // Recovery evidence is bounded even if a server never acknowledges an
      // abandoned legacy session. Active gaps are normally removed above as
      // soon as the contiguous cursor advances.
      database.runSync(
        "DELETE FROM delivered_points WHERE acknowledged_at < ?",
        new Date(Date.now() - 14 * 24 * 60 * 60_000).toISOString(),
      );
    });
    return recovered;
  },

  deleteTrackingSession(trackingSessionId: string) {
    const row = database.getFirstSync<{ count: number }>(
      "SELECT COUNT(*) AS count FROM pending_points WHERE tracking_session_id = ?",
      trackingSessionId,
    );
    database.runSync("DELETE FROM pending_points WHERE tracking_session_id = ?", trackingSessionId);
    database.runSync("DELETE FROM delivered_points WHERE tracking_session_id = ?", trackingSessionId);
    return row?.count ?? 0;
  },

  count(trackingSessionId?: string) {
    const row = trackingSessionId
      ? database.getFirstSync<{ count: number }>(
          "SELECT COUNT(*) AS count FROM pending_points WHERE tracking_session_id = ?",
          trackingSessionId,
        )
      : database.getFirstSync<{ count: number }>(
          "SELECT COUNT(*) AS count FROM pending_points",
        );
    return row?.count ?? 0;
  },

  health(trackingSessionId?: string) {
    const pending = trackingSessionId
      ? database.getFirstSync<{ count: number; oldest: string | null }>(
          "SELECT COUNT(*) AS count, MIN(captured_at) AS oldest FROM pending_points WHERE tracking_session_id = ?",
          trackingSessionId,
        )
      : database.getFirstSync<{ count: number; oldest: string | null }>(
          "SELECT COUNT(*) AS count, MIN(captured_at) AS oldest FROM pending_points",
        );
    const archived = trackingSessionId
      ? database.getFirstSync<{ count: number }>(
          "SELECT COUNT(*) AS count FROM delivered_points WHERE tracking_session_id = ?",
          trackingSessionId,
        )
      : database.getFirstSync<{ count: number }>("SELECT COUNT(*) AS count FROM delivered_points");
    const runtime = database.getFirstSync<{ last_captured_at: string | null; last_sequence_number: number | null; last_ack_sequence: number | null; missing_sequence_count: number }>(
      "SELECT last_captured_at, last_sequence_number, last_ack_sequence, missing_sequence_count FROM tracking_runtime WHERE singleton_id = 1",
    );
    return {
      queueDepth: pending?.count ?? 0,
      oldestQueuedAt: pending?.oldest ?? null,
      lastCapturedAt: runtime?.last_captured_at ?? null,
      lastSequenceNumber: runtime?.last_sequence_number ?? null,
      lastAcknowledgedSequence: runtime?.last_ack_sequence ?? null,
      missingSequenceCount: runtime?.missing_sequence_count ?? 0,
      recoveryArchiveDepth: archived?.count ?? 0,
    };
  },

  enqueueCheckout(action: Omit<PendingCheckout, "createdAt">) {
    database.runSync(
      `INSERT OR REPLACE INTO pending_attendance_actions
        (id, action, employee_id, attendance_session_id, tracking_session_id, device_id, location_json, created_at)
       VALUES (?, 'CHECK_OUT', ?, ?, ?, ?, ?, ?)`,
      action.id,
      action.employeeId,
      action.attendanceSessionId,
      action.trackingSessionId,
      action.deviceId,
      JSON.stringify(action.location),
      // Tap time on the server's clock: a phone clock running slow used to
      // record the checkout minutes early.
      new Date(serverNow()).toISOString(),
    );
  },

  getPendingCheckout(employeeId: string): PendingCheckout | null {
    const row = database.getFirstSync<{
      id: string;
      employee_id: string | null;
      attendance_session_id: string;
      tracking_session_id: string | null;
      device_id: string;
      location_json: string;
      created_at: string;
    }>(
      `SELECT id, employee_id, attendance_session_id, tracking_session_id, device_id, location_json, created_at
       FROM pending_attendance_actions
       WHERE employee_id = ? OR employee_id IS NULL
       ORDER BY CASE WHEN employee_id = ? THEN 0 ELSE 1 END, created_at ASC
       LIMIT 1`,
      employeeId,
      employeeId,
    );
    if (!row) return null;
    return {
      id: row.id,
      employeeId: row.employee_id || employeeId,
      attendanceSessionId: row.attendance_session_id,
      trackingSessionId: row.tracking_session_id,
      deviceId: row.device_id,
      location: JSON.parse(row.location_json) as CapturedPosition,
      createdAt: row.created_at,
    };
  },

  deletePendingCheckout(id: string) {
    database.runSync("DELETE FROM pending_attendance_actions WHERE id = ?", id);
  },

  logCompliance(eventType: string, details?: Record<string, unknown>) {
    database.runSync(
      `INSERT INTO compliance_events (event_type, occurred_at, details_json)
       VALUES (?, ?, ?)`,
      eventType,
      new Date().toISOString(),
      details ? JSON.stringify(details) : null,
    );
  },

  setRuntime(runtime: TrackingRuntime) {
    const previous = database.getFirstSync<{
      tracking_session_id: string | null;
      last_captured_at: string | null;
      last_sequence_number: number | null;
    }>(
      `SELECT tracking_session_id, last_captured_at, last_sequence_number
       FROM tracking_runtime WHERE singleton_id = 1`,
    );
    const sessionChanged = previous?.tracking_session_id !== runtime.trackingSessionId;
    database.runSync(
      `INSERT INTO tracking_runtime
        (singleton_id, tracking_session_id, policy_tracking, last_captured_at, last_sequence_number,
         last_ack_sequence, missing_sequence_count, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(singleton_id) DO UPDATE SET
         tracking_session_id = excluded.tracking_session_id,
         policy_tracking = excluded.policy_tracking,
         last_captured_at = excluded.last_captured_at,
         last_sequence_number = excluded.last_sequence_number,
         last_ack_sequence = excluded.last_ack_sequence,
         missing_sequence_count = excluded.missing_sequence_count,
         updated_at = excluded.updated_at`,
      runtime.trackingSessionId,
      runtime.policyTracking ? 1 : 0,
      sessionChanged ? null : previous?.last_captured_at ?? null,
      sessionChanged ? null : previous?.last_sequence_number ?? null,
      sessionChanged ? null : database.getFirstSync<{ last_ack_sequence: number | null }>("SELECT last_ack_sequence FROM tracking_runtime WHERE singleton_id = 1")?.last_ack_sequence ?? null,
      sessionChanged ? 0 : database.getFirstSync<{ missing_sequence_count: number }>("SELECT missing_sequence_count FROM tracking_runtime WHERE singleton_id = 1")?.missing_sequence_count ?? 0,
      new Date().toISOString(),
    );
  },

  getRuntime(): TrackingRuntime {
    const row = database.getFirstSync<{
      tracking_session_id: string | null;
      policy_tracking: number;
    }>(
      `SELECT tracking_session_id, policy_tracking
       FROM tracking_runtime WHERE singleton_id = 1`,
    );
    return {
      trackingSessionId: row?.tracking_session_id ?? null,
      policyTracking: row?.policy_tracking === 1,
    };
  },
};
