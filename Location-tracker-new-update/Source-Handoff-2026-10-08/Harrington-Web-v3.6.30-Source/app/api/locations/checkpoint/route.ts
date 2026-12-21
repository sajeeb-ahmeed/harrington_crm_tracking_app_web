import { saveTrackingProgress } from "@/lib/domain/tracking-progress";
import { AttendanceSession, TrackingSession } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";
import { recordZoneTransition } from "@/lib/domain/zone-tracking";
import { distanceMeters, trackingConfig } from "@/lib/geo";
import { emitRealtime } from "@/lib/realtime";
import { PERMISSIONS } from "@/lib/permissions";
import { jsonError } from "@/lib/request";
import { CheckpointWriteBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";

export const runtime = "nodejs";

const STATIONARY_EVIDENCE_INTERVAL_MS = 10 * 60_000;

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN);
    const body = await parseJsonBody(request, CheckpointWriteBody);
    if (!["HEARTBEAT", "MANUAL_PING"].includes(body.source)) {
      return Response.json({ error: "Business-event checkpoints must be created by their owning attendance, visit, catalog, follow-up, or task action." }, { status: 400 });
    }
    if (body.employeeId && body.employeeId !== actor.id) {
      return Response.json({ error: "A browser checkpoint can be submitted only for the signed-in employee." }, { status: 403 });
    }
    const attendance = await AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean();
    if (!attendance) return Response.json({ error: "An open attendance session is required." }, { status: 409 });
    const tracking = attendance.trackingSessionId
      ? await TrackingSession.findOne({ id: attendance.trackingSessionId, employeeId: actor.id, status: "ACTIVE" })
      : null;
    if (body.source === "HEARTBEAT" && !tracking) return Response.json({ error: "An active live-tracking session is required." }, { status: 409 });
    const reportedLocation = {
      latitude: body.location.latitude,
      longitude: body.location.longitude,
      accuracy: body.location.accuracy,
      capturedAt: new Date(body.location.capturedAt),
      placeLabel: body.location.placeLabel ?? null,
    };
    if (tracking) {
      tracking.lastReportedLocation = reportedLocation;
      tracking.lastHeartbeatAt = reportedLocation.capturedAt;
    }
    // Continuous tracking: persist a heartbeat whenever the employee has actually
    // moved at least `minimumMovementMeters` since the last stored point. This keeps
    // every real movement while dropping GPS jitter from a stationary device.
    // Set the movement threshold to 0 (LOCATION_MINIMUM_MOVEMENT_METERS) to store
    // every raw sample instead.
    if (body.source === "HEARTBEAT" && tracking?.lastLocation) {
      const movedMeters = distanceMeters(
        { latitude: tracking.lastLocation.latitude, longitude: tracking.lastLocation.longitude },
        { latitude: body.location.latitude, longitude: body.location.longitude },
      );
      const minMovement = typeof tracking.minimumMovementMeters === "number" ? tracking.minimumMovementMeters : 25;
      const lastPersistedMs = tracking.lastPersistedAt ? new Date(tracking.lastPersistedAt).getTime() : 0;
      const stationaryAnchorDue = !lastPersistedMs
        || reportedLocation.capturedAt.getTime() - lastPersistedMs >= STATIONARY_EVIDENCE_INTERVAL_MS;
      if (movedMeters < minMovement && !stationaryAnchorDue) {
        await saveTrackingProgress(tracking);
        emitRealtime("location:update", {
          employeeId: actor.id,
          latest: { ...reportedLocation, source: body.source },
        }, [`location:${actor.id}`]);
        return Response.json({ persisted: false, reason: "No significant movement since last checkpoint.", latest: reportedLocation });
      }
    }
    const checkpoint = await writeCheckpoint({
      employeeId: actor.id,
      source: body.source,
      location: body.location,
      attendanceSessionId: attendance.id,
      trackingSessionId: tracking?.id ?? null,
      userAgent: request.headers.get("user-agent") || "",
    });
    if (tracking) {
      tracking.lastLocation = {
        latitude: checkpoint.latitude,
        longitude: checkpoint.longitude,
        accuracy: checkpoint.accuracy,
        capturedAt: checkpoint.capturedAt,
        placeLabel: checkpoint.place?.formatted || checkpoint.place?.placeName || body.location.placeLabel || null,
      };
      tracking.lastReportedLocation = tracking.lastLocation;
      tracking.lastHeartbeatAt = checkpoint.capturedAt;
      tracking.lastPersistedAt = checkpoint.capturedAt;
      tracking.lastPlaceId = checkpoint.place?.id || tracking.lastPlaceId || null;
      // Zone enter/leave detection (skip the config read when no zones are in play).
      const { geofences } = await trackingConfig();
      if (geofences.length || tracking.lastZoneId) {
        await recordZoneTransition({
          tracking,
          employeeName: actor.name,
          managerUserId: actor.managerUserId,
          point: { latitude: checkpoint.latitude, longitude: checkpoint.longitude },
          capturedAt: new Date(checkpoint.capturedAt),
          geofences,
        });
      }
      await saveTrackingProgress(tracking);
      // Push to authorized live viewers (dashboard/map). The socket server places
      // them in `location:{employeeId}` rooms on connect based on their scope.
      emitRealtime("location:update", {
        employeeId: actor.id,
        latest: {
          latitude: checkpoint.latitude,
          longitude: checkpoint.longitude,
          accuracy: checkpoint.accuracy,
          capturedAt: checkpoint.capturedAt,
          source: checkpoint.source,
        },
      }, [`location:${actor.id}`]);
    }
    return Response.json({ persisted: true, checkpoint }, { status: 201 });
  } catch (error) {
    return jsonError(error, "Could not save the location checkpoint.");
  }
}
