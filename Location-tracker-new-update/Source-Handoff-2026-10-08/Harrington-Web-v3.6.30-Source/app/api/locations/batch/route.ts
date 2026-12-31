import { saveTrackingProgress } from "@/lib/domain/tracking-progress";
import { AttendanceSession, LocationDevice, TrackingSession } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";
import { recordZoneTransition } from "@/lib/domain/zone-tracking";
import { distanceMeters, trackingConfig } from "@/lib/geo";
import { emitRealtime } from "@/lib/realtime";
import { PERMISSIONS } from "@/lib/permissions";
import { jsonError } from "@/lib/request";
import { CheckpointBatchBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";
import { resolveDeviceConsent } from "@/lib/domain/location-consent";
import { logger } from "@/lib/logger";
import { lateRoute } from "@/lib/domain/late-route";
import { existingLocationClientPointIds, locationRows } from "@/lib/domain/location-store";
import { recordDeviceHealth } from "@/lib/domain/device-health";
import { recordTrackingAnomaly } from "@/lib/domain/tracking-anomaly";
import { mergeLocationSequences } from "@/lib/domain/location-sequence";

export const runtime = "nodejs";

const CLOSED_SESSION_SYNC_WINDOW_MS = 7 * 24 * 60 * 60_000;
const SESSION_POINT_GRACE_MS = 5 * 60_000;
// Keep a low-volume evidence anchor while the handset is stationary. Live
// freshness still uses every reported sample, while one stored point per ten
// minutes prevents a legitimate client stay from becoming an hourly history
// gap without turning GPS jitter into a fake route.
const STATIONARY_EVIDENCE_INTERVAL_MS = 10 * 60_000;

type PointDisposition = { clientPointId: string; reason: string; retryable?: boolean };

function mysqlErrorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
}


// Offline-tolerant ingestion for native/background trackers. Open sessions are
// accepted normally. A recently closed session can also reconcile points captured
// during its own attendance window so a checkout that reached the server before
// its queued coordinates cannot permanently strand the device queue.
export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN);
    const body = await parseJsonBody(request, CheckpointBatchBody);

    const { consent, requirement } = await resolveDeviceConsent({ employeeId: actor.id, deviceId: body.deviceId, request });
    if (!consent) {
      return Response.json({
        error: `Active location consent policy version ${requirement.requiredPolicyVersion} is required.`,
        policyVersion: requirement.requiredPolicyVersion,
      }, { status: 412 });
    }
    if (requirement.legacyCompatibility) {
      logger.info({ employeeId: actor.id, deviceId: body.deviceId, route: "locations:batch", policyVersion: 1 }, "Legacy location-consent compatibility used");
    }
    const receivedAt = new Date();
    const device = await LocationDevice.findOne({ employeeId: actor.id, deviceId: body.deviceId }).lean();
    await LocationDevice.updateOne({ employeeId: actor.id, deviceId: body.deviceId }, { $set: { lastSeenAt: receivedAt, lastServerReceiptAt: receivedAt } });

    let attendance = await AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean();
    let tracking = attendance?.trackingSessionId
      ? await TrackingSession.findOne({ id: attendance.trackingSessionId, employeeId: actor.id, status: "ACTIVE" })
      : null;
    let historicalRecovery = false;

    // Leftover points for this phone's own closed session (checked out on a
    // weak connection, or closed because the employee checked in on another
    // phone) are accepted even when a newer session is open. They were
    // rejected with 409 forever, leaving a permanent gap in the route.
    if (body.trackingSessionId && body.trackingSessionId !== tracking?.id) {
      const requested = await TrackingSession.findOne({ id: body.trackingSessionId, employeeId: actor.id });
      const owner = requested?.attendanceSessionId
        ? await AttendanceSession.findOne({ id: requested.attendanceSessionId, employeeId: actor.id }).lean()
        : null;
      if (requested && owner && owner.status === "CLOSED" && owner.checkOutTime && (!owner.deviceId || owner.deviceId === body.deviceId)) {
        if (Date.now() - new Date(owner.checkOutTime).getTime() > CLOSED_SESSION_SYNC_WINDOW_MS) {
          return Response.json({ error: "The offline reconciliation window for this attendance session has expired." }, { status: 410 });
        }
        attendance = owner;
        tracking = requested;
        historicalRecovery = true;
      }
    }

    if (historicalRecovery) {
      // Validated above.
    } else if (attendance) {
      if (attendance.deviceId && attendance.deviceId !== body.deviceId) {
        return Response.json({ error: "This attendance session belongs to another registered device." }, { status: 409 });
      }
      if (!tracking) return Response.json({ error: "An active live-tracking session is required." }, { status: 409 });
      if (body.trackingSessionId && body.trackingSessionId !== tracking.id) {
        return Response.json({ error: "The tracking session does not match the active attendance session." }, { status: 409 });
      }
    } else {
      if (!body.trackingSessionId) return Response.json({ error: "An open attendance session is required." }, { status: 409 });
      tracking = await TrackingSession.findOne({ id: body.trackingSessionId, employeeId: actor.id });
      if (!tracking || !tracking.attendanceSessionId) {
        return Response.json({ error: "The requested tracking session was not found." }, { status: 409 });
      }
      attendance = await AttendanceSession.findOne({ id: tracking.attendanceSessionId, employeeId: actor.id }).lean();
      if (!attendance || attendance.status !== "CLOSED" || !attendance.checkOutTime) {
        return Response.json({ error: "The requested attendance session is not eligible for historical reconciliation." }, { status: 409 });
      }
      if (attendance.deviceId && attendance.deviceId !== body.deviceId) {
        return Response.json({ error: "This attendance session belongs to another registered device." }, { status: 409 });
      }
      if (Date.now() - new Date(attendance.checkOutTime).getTime() > CLOSED_SESSION_SYNC_WINDOW_MS) {
        return Response.json({ error: "The offline reconciliation window for this attendance session has expired." }, { status: 410 });
      }
      historicalRecovery = true;
    }
    if (!tracking || !attendance) {
      return Response.json({ error: "An active live-tracking session is required." }, { status: 409 });
    }

    const minMovement = typeof tracking.minimumMovementMeters === "number" ? tracking.minimumMovementMeters : 25;
    if (body.health && device) {
      await recordDeviceHealth({
        device,
        health: body.health,
        checkedIn: !historicalRecovery,
        trackingSessionId: tracking.id,
        receivedAt,
      });
    }
    const { geofences } = await trackingConfig();
    const zonesActive = !historicalRecovery && (geofences.length > 0 || Boolean(tracking.lastZoneId));

    const points = [...body.points].sort(
      (a, b) => new Date(a.location.capturedAt).getTime() - new Date(b.location.capturedAt).getTime(),
    );
    const newestReportedPoint = points.at(-1) ?? null;
    const knownIds = await existingLocationClientPointIds(actor.id, points.map((point) => point.clientPointId));
    const seenIds = new Set<string>();

    let lastLoc = historicalRecovery
      ? null
      : tracking.lastLocation
        ? { latitude: tracking.lastLocation.latitude, longitude: tracking.lastLocation.longitude }
        : null;
    let lastCapturedMs = historicalRecovery
      ? 0
      : tracking.lastPersistedAt
        ? new Date(tracking.lastPersistedAt).getTime()
        : 0;

    const persisted: Array<{ latitude: number; longitude: number; accuracy: number; capturedAt: Date; source: string; quality?: string; sequenceNumber?: number | null; recovered?: boolean; placeId?: string | null; placeLabel?: string | null; speedMetersPerSecond?: number | null; headingDegrees?: number | null }> = [];
    const acceptedIds: string[] = [];
    const skipped: PointDisposition[] = [];
    const rejected: PointDisposition[] = [];
    const anomalies: Array<{ flags: string[]; point: { latitude: number; longitude: number; accuracy: number; capturedAt: Date } }> = [];

    const attendanceStartMs = new Date(attendance.checkInTime).getTime();
    const attendanceEndMs = attendance.checkOutTime ? new Date(attendance.checkOutTime).getTime() : Number.POSITIVE_INFINITY;
    const reportedSequences = [...new Set(points.map((point) => point.sequenceNumber).filter((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0))].sort((a, b) => a - b);
    const sequenceState = historicalRecovery
      ? null
      : mergeLocationSequences({
          highestReceived: tracking.lastSequenceNumber ?? 0,
          contiguousAcknowledged: tracking.contiguousSequenceNumber ?? tracking.lastSequenceNumber ?? 0,
          missing: tracking.missingSequenceNumbers ?? [],
        }, reportedSequences);

    // Positions older than the last stored one fill holes in the route. They
    // never change the live position, the current place or the work zone.
    const storedUntilMs = lastCapturedMs;
    const isLate = (capturedMs: number) => capturedMs <= storedUntilMs && capturedMs >= attendanceStartMs;
    const lateTimes = points.map((point) => new Date(point.location.capturedAt).getTime()).filter(isLate);
    const route = lateTimes.length
      ? lateRoute(await locationRows({
          employeeId: actor.id,
          capturedAt: { $gte: new Date(lateTimes[0] - STATIONARY_EVIDENCE_INTERVAL_MS), $lte: new Date(lateTimes.at(-1)!) },
        }), { minMovement, anchorMs: STATIONARY_EVIDENCE_INTERVAL_MS })
      : null;
    let filled = 0;

    for (const point of points) {
      if (knownIds.has(point.clientPointId) || seenIds.has(point.clientPointId)) {
        skipped.push({ clientPointId: point.clientPointId, reason: "duplicate" });
        continue;
      }
      seenIds.add(point.clientPointId);
      const capturedMs = new Date(point.location.capturedAt).getTime();
      // One point stamped by a badly skewed handset clock used to throw inside
      // writeCheckpoint and fail the whole batch with a 500, leaving the device
      // queue stuck forever. Reject only that point, permanently.
      if (
        !Number.isFinite(capturedMs)
        || capturedMs > receivedAt.getTime() + 5 * 60_000
        || capturedMs < receivedAt.getTime() - CLOSED_SESSION_SYNC_WINDOW_MS
      ) {
        rejected.push({ clientPointId: point.clientPointId, reason: "timestamp_out_of_range", retryable: false });
        continue;
      }

      if (historicalRecovery && (capturedMs < attendanceStartMs - SESSION_POINT_GRACE_MS || capturedMs > attendanceEndMs + (attendance.closureType === "DEVICE_SWITCH" ? 0 : SESSION_POINT_GRACE_MS))) {
        rejected.push({ clientPointId: point.clientPointId, reason: "outside_attendance_window", retryable: false });
        continue;
      }
      const late = isLate(capturedMs);
      const spot = { latitude: point.location.latitude, longitude: point.location.longitude, capturedAt: point.location.capturedAt };
      if (late && !route?.needs(spot)) {
        skipped.push({ clientPointId: point.clientPointId, reason: "below_movement_threshold" });
        continue;
      }
      if (!late && lastCapturedMs && capturedMs <= lastCapturedMs) {
        skipped.push({ clientPointId: point.clientPointId, reason: "not_newer_than_last_persisted" });
        continue;
      }
      if (!late && lastLoc) {
        const moved = distanceMeters(lastLoc, { latitude: point.location.latitude, longitude: point.location.longitude });
        const stationaryAnchorDue = !lastCapturedMs || capturedMs - lastCapturedMs >= STATIONARY_EVIDENCE_INTERVAL_MS;
        if (moved < minMovement && !stationaryAnchorDue) {
          skipped.push({ clientPointId: point.clientPointId, reason: "below_movement_threshold" });
          continue;
        }
      }

      try {
        const checkpoint = await writeCheckpoint({
          employeeId: actor.id,
          source: point.source,
          location: point.location,
          attendanceSessionId: attendance.id,
          trackingSessionId: tracking.id,
          userAgent: request.headers.get("user-agent") || "",
          allowHistorical: true,
          late,
          clientPointId: point.clientPointId,
          offlineSync: receivedAt.getTime() - capturedMs > 30_000,
          sequenceNumber: point.sequenceNumber ?? null,
          receivedAt,
        });
        if (checkpoint.suspicionFlags?.length) {
          anomalies.push({
            flags: checkpoint.suspicionFlags,
            point: { latitude: checkpoint.latitude, longitude: checkpoint.longitude, accuracy: checkpoint.accuracy, capturedAt: checkpoint.capturedAt },
          });
        }
        if (late) {
          route?.add(spot);
          acceptedIds.push(point.clientPointId);
          filled += 1;
          continue;
        }
        lastLoc = { latitude: checkpoint.latitude, longitude: checkpoint.longitude };
        lastCapturedMs = new Date(checkpoint.capturedAt).getTime();
        if (zonesActive) {
          await recordZoneTransition({
            tracking,
            employeeName: actor.name,
            managerUserId: actor.managerUserId,
            point: { latitude: checkpoint.latitude, longitude: checkpoint.longitude },
            capturedAt: new Date(checkpoint.capturedAt),
            geofences,
          });
        }
        acceptedIds.push(point.clientPointId);
        persisted.push({
          latitude: checkpoint.latitude,
          longitude: checkpoint.longitude,
          accuracy: checkpoint.accuracy,
          capturedAt: checkpoint.capturedAt,
          source: checkpoint.source,
          quality: checkpoint.quality,
          sequenceNumber: checkpoint.sequenceNumber ?? null,
          recovered: checkpoint.offlineSync === true,
          placeId: checkpoint.place?.id || checkpoint.placeId || null,
          placeLabel: checkpoint.place?.formatted || checkpoint.place?.placeName || point.location.placeLabel || null,
          speedMetersPerSecond: checkpoint.speedMetersPerSecond ?? null,
          headingDegrees: checkpoint.headingDegrees ?? null,
        });
      } catch (error) {
        // A duplicate can still race the preflight query. Treat that as a resolved
        // idempotent event; all other database/runtime failures fail the request so
        // the mobile queue remains intact and can retry safely.
        if (mysqlErrorCode(error) === "ER_DUP_ENTRY") {
          skipped.push({ clientPointId: point.clientPointId, reason: "duplicate" });
          continue;
        }
        throw error;
      }
    }

    if (filled) logger.info({ employeeId: actor.id, route: "locations:batch", filled, late: lateTimes.length }, "Late positions added to the route");

    let latestForRealtime: { latitude: number; longitude: number; accuracy: number; capturedAt: Date; source: string; placeLabel?: string | null; speedMetersPerSecond?: number | null; headingDegrees?: number | null } | null = null;
    if (!historicalRecovery && newestReportedPoint) {
      const reportedAt = new Date(newestReportedPoint.location.capturedAt);
      const previousHeartbeatMs = tracking.lastHeartbeatAt ? new Date(tracking.lastHeartbeatAt).getTime() : 0;
      if (reportedAt.getTime() > previousHeartbeatMs) {
        tracking.lastReportedLocation = {
          latitude: newestReportedPoint.location.latitude,
          longitude: newestReportedPoint.location.longitude,
          accuracy: newestReportedPoint.location.accuracy,
          capturedAt: reportedAt,
          placeLabel: newestReportedPoint.location.placeLabel ?? null,
          speedMetersPerSecond: newestReportedPoint.location.speedMetersPerSecond ?? null,
          headingDegrees: newestReportedPoint.location.headingDegrees ?? null,
        };
        tracking.lastHeartbeatAt = reportedAt;
        latestForRealtime = { ...tracking.lastReportedLocation, source: newestReportedPoint.source };
      }
    }

    if (persisted.length && !historicalRecovery) {
      const newest = persisted[persisted.length - 1];
      tracking.lastLocation = {
        latitude: newest.latitude,
        longitude: newest.longitude,
        accuracy: newest.accuracy,
        capturedAt: newest.capturedAt,
        speedMetersPerSecond: newest.speedMetersPerSecond ?? null,
        headingDegrees: newest.headingDegrees ?? null,
        placeLabel: newest.placeLabel ?? null,
      };
      tracking.lastPersistedAt = newest.capturedAt;
      tracking.lastPlaceId = newest.placeId || tracking.lastPlaceId || null;
      if (!latestForRealtime || newest.capturedAt.getTime() >= latestForRealtime.capturedAt.getTime()) {
        tracking.lastReportedLocation = tracking.lastLocation;
        tracking.lastHeartbeatAt = newest.capturedAt;
        tracking.lastQuality = newest.quality === "HIGH" || newest.quality === "MEDIUM" ? newest.quality : "LOW";
        latestForRealtime = newest;
      }
    }
    if (!historicalRecovery && sequenceState && reportedSequences.length) {
      tracking.lastSequenceNumber = sequenceState.highestReceived;
      tracking.contiguousSequenceNumber = sequenceState.contiguousAcknowledged;
      tracking.missingSequenceNumbers = sequenceState.missing;
    }
    if (!historicalRecovery) tracking.lastServerReceiptAt = receivedAt;
    if (!historicalRecovery && (latestForRealtime || persisted.length || reportedSequences.length)) await saveTrackingProgress(tracking);
    if (!historicalRecovery && device && newestReportedPoint) {
      const quality = persisted.at(-1)?.quality ?? "LOW";
      await LocationDevice.updateOne({ id: device.id }, { $set: {
        lastCapturedAt: new Date(newestReportedPoint.location.capturedAt),
        lastServerReceiptAt: receivedAt,
        lastSequenceNumber: tracking.lastSequenceNumber ?? null,
        lastAcknowledgedSequence: tracking.contiguousSequenceNumber ?? null,
        missingSequenceCount: tracking.missingSequenceNumbers?.length ?? 0,
        lastQuality: quality,
      } });
    }
    if (latestForRealtime) {
      emitRealtime("location:update", {
        employeeId: actor.id,
        points: persisted,
        latest: latestForRealtime,
        cursor: receivedAt.toISOString(),
      }, [`location:${actor.id}`]);
    }
    for (const anomaly of anomalies) {
      await recordTrackingAnomaly({
        employeeId: actor.id,
        employeeName: actor.name,
        employeeReference: actor.employeeId || actor.email,
        trackingSessionId: tracking.id,
        deviceId: body.deviceId,
        flags: anomaly.flags,
        point: anomaly.point,
      });
    }

    return Response.json(
      {
        accepted: acceptedIds.length,
        skipped: skipped.length,
        rejected: rejected.length,
        total: points.length,
        acceptedIds,
        skippedPoints: skipped,
        rejectedPoints: rejected,
        historicalRecovery,
        serverReceivedAt: receivedAt,
        sequence: {
          lastAcknowledged: tracking.lastSequenceNumber ?? null,
          highestReceived: tracking.lastSequenceNumber ?? null,
          contiguousAcknowledged: tracking.contiguousSequenceNumber ?? tracking.lastSequenceNumber ?? null,
          missing: tracking.missingSequenceNumbers ?? [],
          contiguous: (tracking.missingSequenceNumbers?.length ?? 0) === 0,
        },
      },
      { status: acceptedIds.length ? 201 : 200 },
    );
  } catch (error) {
    return jsonError(error, "Could not save the location batch.");
  }
}
