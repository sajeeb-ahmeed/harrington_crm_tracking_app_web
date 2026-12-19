import { createHash, randomUUID } from "node:crypto";
import {
  ActivityLog,
  AttendanceSession,
  LocationDevice,
  Notification,
  TrackingSession,
  User,
} from "@/db/models";
import { config } from "@/lib/env";
import { notifyUsers, createNotification } from "@/lib/notify";
import { escalateOpenTrackingIncidents, openOrRefreshTrackingIncident, reconcileClosedSessionIncidents } from "@/lib/domain/tracking-incidents";

type Timestamp = Date | string | number | null | undefined;

export type TrackingWatchdogAssessment = {
  stale: boolean;
  ageSeconds: number;
  lastSignalAt: Date;
};

const dateValue = (value: Timestamp): Date | null => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

export function assessTrackingWatchdog(input: {
  now: Date;
  checkInAt: Timestamp;
  deviceSeenAt: Timestamp;
  heartbeatAt: Timestamp;
  reportedLocationAt: Timestamp;
  staleSeconds: number;
}): TrackingWatchdogAssessment {
  const candidates = [
    dateValue(input.checkInAt),
    dateValue(input.deviceSeenAt),
    dateValue(input.heartbeatAt),
    dateValue(input.reportedLocationAt),
  ].filter((value): value is Date => Boolean(value));
  const lastSignalAt = candidates.sort((a, b) => b.getTime() - a.getTime())[0] ?? input.now;
  const ageSeconds = Math.max(0, Math.floor((input.now.getTime() - lastSignalAt.getTime()) / 1_000));
  return {
    stale: ageSeconds >= input.staleSeconds,
    ageSeconds,
    lastSignalAt,
  };
}

const latestDeviceByEmployee = <T extends { employeeId: string; lastSeenAt: Timestamp }>(devices: T[]) => {
  const result = new Map<string, T>();
  for (const device of devices) {
    const current = result.get(device.employeeId);
    if (!current || (dateValue(device.lastSeenAt)?.getTime() ?? 0) > (dateValue(current.lastSeenAt)?.getTime() ?? 0)) {
      result.set(device.employeeId, device);
    }
  }
  return result;
};

const episodeId = (attendanceId: string, deviceId: string, lastSignalAt: Date) =>
  createHash("sha256")
    .update(`${attendanceId}:${deviceId}:${lastSignalAt.toISOString()}`)
    .digest("hex")
    .slice(0, 40);

/**
 * Detects checked-in devices that stopped delivering heartbeats. This is the
 * only reliable server-side signal when Android is powered off, force-stopped,
 * or has no network; the server deliberately does not claim which cause it was.
 */
export async function inspectCheckedInTracking(now = new Date()): Promise<number> {
  await reconcileClosedSessionIncidents(now);
  const attendanceRows = await AttendanceSession.find({ status: "OPEN" }).lean();
  if (!attendanceRows.length) {
    await escalateOpenTrackingIncidents(now);
    return 0;
  }
  const employeeIds = [...new Set(attendanceRows.map((row) => row.employeeId))];
  const trackingIds = attendanceRows.map((row) => row.trackingSessionId).filter((id): id is string => Boolean(id));
  const [users, devices, trackingRows, administratorIds] = await Promise.all([
    User.find({ id: { $in: employeeIds }, status: "ACTIVE" }).select("id employeeId name email").lean(),
    LocationDevice.find({ employeeId: { $in: employeeIds } }).sort({ lastSeenAt: -1 }).lean(),
    TrackingSession.find({ id: { $in: trackingIds }, status: "ACTIVE" }).lean(),
    User.find({
      status: "ACTIVE",
      $or: [
        { role: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
        { roleKey: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
      ],
    }).distinct("id"),
  ]);
  const userById = new Map(users.map((user) => [user.id, user]));
  const trackingById = new Map(trackingRows.map((tracking) => [tracking.id, tracking]));
  const latestByEmployee = latestDeviceByEmployee(devices);
  const deviceByIdentity = new Map(devices.map((device) => [`${device.employeeId}:${device.deviceId}`, device]));
  let created = 0;

  for (const attendance of attendanceRows) {
    const tracking = attendance.trackingSessionId ? trackingById.get(attendance.trackingSessionId) : null;
    const device = attendance.deviceId
      ? deviceByIdentity.get(`${attendance.employeeId}:${attendance.deviceId}`) ?? latestByEmployee.get(attendance.employeeId)
      : latestByEmployee.get(attendance.employeeId);
    const assessment = assessTrackingWatchdog({
      now,
      checkInAt: attendance.checkInTime,
      deviceSeenAt: device?.lastHealthAt ?? device?.lastServerReceiptAt ?? device?.lastSeenAt,
      heartbeatAt: tracking?.lastHeartbeatAt,
      reportedLocationAt: tracking?.lastReportedLocation?.capturedAt,
      staleSeconds: config.trackingWatchdogStaleSeconds,
    });
    if (!assessment.stale) continue;

    if (device) {
      await LocationDevice.updateOne({ id: device.id }, { $set: {
        lastSyncState: "OFFLINE",
        lastSyncReason: `No server receipt for ${assessment.ageSeconds}s`,
        interruptionStartedAt: device.interruptionStartedAt ?? assessment.lastSignalAt,
      } });
    }

    const deviceId = device?.deviceId || attendance.deviceId || "unregistered-device";
    const incidentId = episodeId(attendance.id, deviceId, assessment.lastSignalAt);
    const user = userById.get(attendance.employeeId);
    const identity = user
      ? `${user.name} (${user.employeeId || user.email})`
      : attendance.employeeId;
    const position = tracking?.lastReportedLocation;
    const coordinateEvidence = position
      ? `${position.latitude.toFixed(6)}, ${position.longitude.toFixed(6)} ±${Math.round(position.accuracy)}m captured ${new Date(position.capturedAt).toISOString()}`
      : "no reported GPS point";
    const permissionEvidence = device
      ? `precise=${device.foregroundPermission}; background=${device.backgroundPermission}; services=${device.locationServicesEnabled}`
      : "no registered device state";
    const adminRecipients = administratorIds.filter((id) => id !== attendance.employeeId);

    const incident = await openOrRefreshTrackingIncident({
      episodeKey: incidentId,
      employeeId: attendance.employeeId,
      deviceId,
      attendanceSessionId: attendance.id,
      trackingSessionId: attendance.trackingSessionId,
      type: "SYNC_INTERRUPTION",
      severity: "CRITICAL",
      reasonCode: "SERVER_RECEIPT_STALE",
      title: "Checked-in device sync interrupted",
      summary: `No authenticated device receipt has reached the server for ${assessment.ageSeconds}s. The remote cause cannot be proven while the device is unreachable.`,
      startedAt: assessment.lastSignalAt,
      observedAt: now,
      evidence: {
        ageSeconds: assessment.ageSeconds,
        lastSignalAt: assessment.lastSignalAt.toISOString(),
        appVersion: device?.appVersion || null,
        buildNumber: device?.buildNumber ?? null,
        manufacturer: device?.manufacturer ?? null,
        modelName: device?.modelName ?? null,
        foregroundPermission: device?.foregroundPermission ?? null,
        backgroundPermission: device?.backgroundPermission ?? null,
        locationServicesEnabled: device?.locationServicesEnabled ?? null,
        serviceRunning: device?.serviceRunning ?? null,
        backgroundRestricted: device?.backgroundRestricted ?? null,
        queueDepth: device?.queueDepth ?? null,
        lastReportedLocation: position ?? null,
        cause: "REMOTE_DEVICE_UNREACHABLE_CAUSE_UNCONFIRMED",
      },
    });
    // One alert and one audit row per interruption. With no administrator to
    // notify there is never a notification to find, and every check
    // wrote the same audit row again: 2,072 rows in one day.
    if (!incident.created && (!adminRecipients.length || await Notification.exists({
      entityType: "TRACKING_SYNC_INTERRUPTION_ADMIN",
      entityId: incidentId,
    }))) continue;

    const existingEmployeeNotice = await Notification.exists({
      userId: attendance.employeeId,
      entityType: "TRACKING_SYNC_INTERRUPTION_USER",
      entityId: incidentId,
    });
    if (!existingEmployeeNotice) {
      await createNotification({
        userId: attendance.employeeId,
        type: "WORK_SESSION_SYNC_INTERRUPTED",
        title: "Work session connection needs attention",
        message: "Harrington Field has not received a recent work-session update from this company device. Reopen the app and restore the required device access before continuing.",
        priority: "HIGH",
        entityType: "TRACKING_SYNC_INTERRUPTION_USER",
        entityId: incidentId,
      });
    }
    if (adminRecipients.length) {
      await notifyUsers(adminRecipients, {
        type: "TRACKING_SYNC_INTERRUPTED",
        title: "Checked-in device stopped syncing",
        message: `${identity} remains checked in, but no device heartbeat has reached the server for ${assessment.ageSeconds}s. Last signal ${assessment.lastSignalAt.toISOString()}; device ${deviceId}; app ${device?.appVersion || "unknown"} (${device?.buildNumber ?? "unknown"}); ${permissionEvidence}; last position ${coordinateEvidence}. The remote cause cannot be proven while the device is unreachable (power, network, Android stop, or device settings). Review the device and employee status.`,
        priority: "CRITICAL",
        actionUrl: `/?view=locations&employeeId=${encodeURIComponent(attendance.employeeId)}`,
        entityType: "TRACKING_SYNC_INTERRUPTION_ADMIN",
        entityId: incidentId,
      });
    }
    await ActivityLog.create({
      id: randomUUID(),
      actorUserId: attendance.employeeId,
      action: "TRACKING_SYNC_INTERRUPTED",
      entityType: "TRACKING_SESSION",
      entityId: attendance.trackingSessionId || attendance.id,
      detail: `Checked-in device heartbeat exceeded ${config.trackingWatchdogStaleSeconds}s. Last signal ${assessment.lastSignalAt.toISOString()}; device ${deviceId}; ${permissionEvidence}; last position ${coordinateEvidence}.`,
      metadata: {
        incidentId,
        attendanceSessionId: attendance.id,
        trackingSessionId: attendance.trackingSessionId,
        employeeId: attendance.employeeId,
        deviceId,
        ageSeconds: assessment.ageSeconds,
        lastSignalAt: assessment.lastSignalAt.toISOString(),
        appVersion: device?.appVersion || null,
        buildNumber: device?.buildNumber ?? null,
        foregroundPermission: device?.foregroundPermission ?? null,
        backgroundPermission: device?.backgroundPermission ?? null,
        locationServicesEnabled: device?.locationServicesEnabled ?? null,
        lastReportedLocation: position ?? null,
        cause: "REMOTE_DEVICE_UNREACHABLE_CAUSE_UNCONFIRMED",
        administratorRecipients: adminRecipients.length,
      },
      ip: null,
      userAgent: null,
      createdAt: now,
    });
    created += 1;
  }

  await escalateOpenTrackingIncidents(now);

  return created;
}
