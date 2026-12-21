import { AttendanceSession, LocationDevice, User } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { recordDeviceHealth } from "@/lib/domain/device-health";
import { incidentTypeFromHealth, openOrRefreshTrackingIncident, recoverTrackingIncidents } from "@/lib/domain/tracking-incidents";
import { resolveDeviceConsent } from "@/lib/domain/location-consent";
import { trackLocationOff } from "@/lib/domain/location-off";
import { notifyUsers } from "@/lib/notify";
import { PERMISSIONS } from "@/lib/permissions";
import { emitRealtime } from "@/lib/realtime";
import { jsonError, requestIp } from "@/lib/request";
import { TrackingHealthBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN);
    const body = await parseJsonBody(request, TrackingHealthBody);
    const [{ consent }, attendance, device] = await Promise.all([
      resolveDeviceConsent({ employeeId: actor.id, deviceId: body.deviceId, request }),
      AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean(),
      LocationDevice.findOne({ employeeId: actor.id, deviceId: body.deviceId }).lean(),
    ]);
    if (!consent || !device) return Response.json({ error: "Active device consent is required." }, { status: 412 });
    if (attendance?.deviceId && attendance.deviceId !== body.deviceId) {
      return Response.json({ error: "This work session belongs to another registered device." }, { status: 409 });
    }
    if (attendance?.trackingSessionId && body.trackingSessionId && attendance.trackingSessionId !== body.trackingSessionId) {
      return Response.json({ error: "The health heartbeat does not match the active work session." }, { status: 409 });
    }

    const result = await recordDeviceHealth({
      device,
      health: body.health,
      checkedIn: Boolean(attendance),
      trackingSessionId: attendance?.trackingSessionId ?? body.trackingSessionId ?? null,
    });
    if (attendance) {
      await trackLocationOff({
        attendance,
        blocked: !result.access.locationServicesEnabled || !result.access.foregroundPermission,
        reportedSince: body.health.locationOffSince,
        now: result.receivedAt,
      });
    }
    emitRealtime("tracking:health", {
      employeeId: actor.id,
      deviceId: body.deviceId,
      state: result.assessment.state,
      reason: result.assessment.reason,
      ageSeconds: result.assessment.ageSeconds,
      queueDepth: body.health.queueDepth,
      receivedAt: result.receivedAt,
      lastCapturedAt: body.health.lastCapturedAt ?? null,
    }, [`location:${actor.id}`]);

    if (attendance && result.assessment.state === "ATTENTION") {
      const incidentType = incidentTypeFromHealth({
        reason: result.assessment.reason,
        ...result.access,
        serviceRunning: body.health.serviceRunning,
        backgroundRestricted: body.health.backgroundRestricted,
      });
      const reasonCode = incidentType === "PERMISSION_REVOKED"
        ? "REQUIRED_DEVICE_ACCESS_UNAVAILABLE"
        : incidentType === "SERVICE_STOPPED"
          ? "TRACKING_SERVICE_NOT_RUNNING"
          : incidentType === "BACKGROUND_RESTRICTED"
            ? "ANDROID_BACKGROUND_RESTRICTED"
            : "DEVICE_HEALTH_ATTENTION";
      const interruptionStart = device.interruptionStartedAt ?? result.receivedAt;
      const opened = await openOrRefreshTrackingIncident({
        episodeKey: `${attendance.id}:${body.deviceId}:${incidentType}:${new Date(interruptionStart).toISOString()}`,
        employeeId: actor.id,
        deviceId: body.deviceId,
        attendanceSessionId: attendance.id,
        trackingSessionId: attendance.trackingSessionId,
        type: incidentType,
        severity: incidentType === "PERMISSION_REVOKED" ? "CRITICAL" : "HIGH",
        reasonCode,
        title: "Work-session device needs attention",
        summary: result.assessment.reason,
        startedAt: new Date(interruptionStart),
        observedAt: result.receivedAt,
        evidence: {
          ...result.access,
          serviceRunning: body.health.serviceRunning ?? null,
          backgroundRestricted: body.health.backgroundRestricted ?? null,
          batteryOptimizationExempt: body.health.batteryOptimizationExempt ?? null,
          queueDepth: body.health.queueDepth,
          appState: body.health.appState,
          lastCapturedAt: body.health.lastCapturedAt ?? null,
          manufacturer: body.health.manufacturer ?? device.manufacturer ?? null,
          modelName: body.health.modelName ?? device.modelName ?? null,
          appVersion: device.appVersion,
          buildNumber: device.buildNumber ?? null,
        },
      });
      if (opened.created) {
        const administratorIds = (await User.find({
          status: "ACTIVE",
          $or: [
            { role: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
            { roleKey: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
          ],
        }).distinct("id")).filter((id) => id !== actor.id);
        if (administratorIds.length) {
          await notifyUsers(administratorIds, {
            type: "TRACKING_DEVICE_ATTENTION",
            title: "Checked-in device needs attention",
            message: `${actor.name} (${actor.employeeId || actor.email}) reported a work-session device issue: ${result.assessment.reason}. Server receipt ${result.receivedAt.toISOString()}; device ${body.deviceId}; queue ${body.health.queueDepth}.`,
            priority: incidentType === "PERMISSION_REVOKED" ? "CRITICAL" : "HIGH",
            actionUrl: `/?view=locations&employeeId=${encodeURIComponent(actor.id)}`,
            entityType: "TRACKING_INCIDENT",
            entityId: opened.incident.id,
            push: false,
          });
        }
      }
    }

    const recoveredIncidents = result.assessment.state === "LIVE" || result.assessment.state === "RECOVERING"
      ? await recoverTrackingIncidents({
        employeeId: actor.id,
        deviceId: body.deviceId,
        recoveredAt: result.receivedAt,
        evidence: {
          state: result.assessment.state,
          serverReceiptAt: result.receivedAt.toISOString(),
          lastCapturedAt: body.health.lastCapturedAt ?? null,
          queueDepth: body.health.queueDepth,
          serviceRunning: body.health.serviceRunning ?? null,
          backgroundRestricted: body.health.backgroundRestricted ?? null,
        },
      })
      : [];

    if (result.recovered || recoveredIncidents.length) {
      const administratorIds = (await User.find({
        status: "ACTIVE",
        $or: [
          { role: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
          { roleKey: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
        ],
      }).distinct("id")).filter((id) => id !== actor.id);
      if (administratorIds.length) {
        await notifyUsers(administratorIds, {
          type: "TRACKING_SYNC_RESTORED",
          title: "Work-session sync restored",
          message: `${actor.name} (${actor.employeeId || actor.email}) resumed device-health delivery. ${body.health.queueDepth} queued update(s) remain; server receipt ${result.receivedAt.toISOString()}.`,
          priority: "LOW",
          actionUrl: `/?view=locations&employeeId=${encodeURIComponent(actor.id)}`,
          entityType: "TRACKING_SYNC_RESTORED",
          entityId: recoveredIncidents[0]?.id || `${actor.id}:${body.deviceId}:${result.receivedAt.toISOString()}`,
          push: false,
        });
      }
      await audit({
        actorUserId: actor.id,
        action: "TRACKING_SYNC_RESTORED",
        entityType: "LOCATION_DEVICE",
        entityId: body.deviceId,
        detail: `Device-health delivery recovered with ${body.health.queueDepth} queued update(s).`,
        ip: requestIp(request),
        userAgent: request.headers.get("user-agent"),
        metadata: { trackingSessionId: attendance?.trackingSessionId ?? null, recoveredIncidentIds: recoveredIncidents.map((incident) => incident.id), health: body.health },
      });
    }
    return Response.json({
      ok: true,
      state: result.assessment.state,
      reason: result.assessment.reason,
      receivedAt: result.receivedAt,
      serverTime: result.receivedAt,
    });
  } catch (error) {
    return jsonError(error, "Could not record device health.");
  }
}
