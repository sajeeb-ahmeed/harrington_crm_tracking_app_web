import { randomUUID } from "node:crypto";
import { AttendanceSession, Notification, TrackingIncident, User, type TrackingIncidentRecord, type TrackingIncidentType } from "@/db/models";
import { audit } from "@/lib/audit";
import { config } from "@/lib/env";
import { notifyUsers } from "@/lib/notify";

export type TrackingIncidentInput = {
  episodeKey: string;
  employeeId: string;
  deviceId: string;
  attendanceSessionId?: string | null;
  trackingSessionId?: string | null;
  type: TrackingIncidentType;
  severity: "MEDIUM" | "HIGH" | "CRITICAL";
  reasonCode: string;
  title: string;
  summary: string;
  evidence: Record<string, unknown>;
  observedAt?: Date;
  startedAt?: Date;
};

const INCIDENT_RESPONSE_MINUTES = { CRITICAL: 5, HIGH: 10, MEDIUM: 20 } as const;

export function incidentResponseWindow(severity: TrackingIncidentRecord["severity"]) {
  return INCIDENT_RESPONSE_MINUTES[severity];
}

export function incidentResponseState(
  incident: Pick<TrackingIncidentRecord, "severity" | "status" | "startedAt" | "acknowledgedAt">,
  now = new Date(),
) {
  const dueAt = new Date(new Date(incident.startedAt).getTime() + incidentResponseWindow(incident.severity) * 60_000);
  const overdue = incident.status !== "RECOVERED" && !incident.acknowledgedAt && now.getTime() > dueAt.getTime();
  return { dueAt, overdue, minutes: incidentResponseWindow(incident.severity) };
}

export function incidentTypeFromHealth(input: {
  reason: string;
  foregroundPermission?: boolean | null;
  backgroundPermission?: boolean | null;
  locationServicesEnabled?: boolean | null;
  serviceRunning?: boolean | null;
  backgroundRestricted?: boolean | null;
}): TrackingIncidentType {
  if (input.foregroundPermission === false || input.backgroundPermission === false || input.locationServicesEnabled === false) return "PERMISSION_REVOKED";
  if (input.serviceRunning === false) return "SERVICE_STOPPED";
  if (input.backgroundRestricted === true) return "BACKGROUND_RESTRICTED";
  return input.reason.toLowerCase().includes("heartbeat") || input.reason.toLowerCase().includes("receipt")
    ? "SYNC_INTERRUPTION"
    : "DEVICE_HEALTH_ATTENTION";
}

export function shouldEscalateIncident(input: Pick<TrackingIncidentRecord, "status" | "startedAt" | "escalatedAt">, now = new Date(), thresholdSeconds = config.trackingIncidentEscalationSeconds) {
  return input.status !== "RECOVERED"
    && !input.escalatedAt
    && now.getTime() - new Date(input.startedAt).getTime() >= thresholdSeconds * 1_000;
}

export async function openOrRefreshTrackingIncident(input: TrackingIncidentInput) {
  const observedAt = input.observedAt ?? new Date();
  const existing = await TrackingIncident.findOne({ episodeKey: input.episodeKey }).lean<TrackingIncidentRecord | null>();
  if (existing) {
    await TrackingIncident.updateOne({ id: existing.id }, { $set: {
      severity: input.severity,
      reasonCode: input.reasonCode,
      title: input.title,
      summary: input.summary,
      evidence: input.evidence,
      lastObservedAt: observedAt,
    }, $inc: { occurrenceCount: 1 } });
    return { incident: { ...existing, severity: input.severity, reasonCode: input.reasonCode, title: input.title, summary: input.summary, evidence: input.evidence, lastObservedAt: observedAt, occurrenceCount: existing.occurrenceCount + 1 }, created: false };
  }
  const created = await TrackingIncident.create({
    id: randomUUID(),
    episodeKey: input.episodeKey,
    employeeId: input.employeeId,
    deviceId: input.deviceId,
    attendanceSessionId: input.attendanceSessionId ?? null,
    trackingSessionId: input.trackingSessionId ?? null,
    type: input.type,
    severity: input.severity,
    status: "OPEN",
    reasonCode: input.reasonCode,
    title: input.title,
    summary: input.summary,
    evidence: input.evidence,
    startedAt: input.startedAt ?? observedAt,
    lastObservedAt: observedAt,
    acknowledgedAt: null,
    acknowledgedBy: null,
    acknowledgementNote: null,
    escalatedAt: null,
    recoveredAt: null,
    recoveryEvidence: null,
    occurrenceCount: 1,
  });
  return { incident: created.toObject(), created: true };
}

export async function recoverTrackingIncidents(input: {
  employeeId: string;
  deviceId?: string | null;
  recoveredAt?: Date;
  evidence: Record<string, unknown>;
}) {
  const filter: Record<string, unknown> = { employeeId: input.employeeId, status: { $in: ["OPEN", "ACKNOWLEDGED"] } };
  if (input.deviceId) filter.deviceId = input.deviceId;
  const active = await TrackingIncident.find(filter).lean<TrackingIncidentRecord[]>();
  const recoveredAt = input.recoveredAt ?? new Date();
  for (const incident of active) {
    await TrackingIncident.updateOne({ id: incident.id }, { $set: {
      status: "RECOVERED",
      recoveredAt,
      recoveryEvidence: input.evidence,
      lastObservedAt: recoveredAt,
    } });
  }
  return active;
}

export async function reconcileClosedSessionIncidents(now = new Date()) {
  const active = await TrackingIncident.find({ status: { $in: ["OPEN", "ACKNOWLEDGED"] } }).lean<TrackingIncidentRecord[]>();
  const attendanceIds = [...new Set(active.map((incident) => incident.attendanceSessionId).filter((id): id is string => Boolean(id)))];
  const employeeIds = [...new Set(active.map((incident) => incident.employeeId))];
  const [closedAttendanceIds, openEmployeeIds] = await Promise.all([
    attendanceIds.length ? AttendanceSession.find({ id: { $in: attendanceIds }, status: "CLOSED" }).distinct("id") : Promise.resolve([]),
    employeeIds.length ? AttendanceSession.find({ employeeId: { $in: employeeIds }, status: "OPEN" }).distinct("employeeId") : Promise.resolve([]),
  ]);
  const closedIds = new Set(closedAttendanceIds);
  const employeesWithOpenAttendance = new Set(openEmployeeIds);
  let recovered = 0;
  for (const incident of active) {
    const linkedSessionClosed = Boolean(incident.attendanceSessionId && closedIds.has(incident.attendanceSessionId));
    const noActiveWorkSession = !incident.attendanceSessionId && !employeesWithOpenAttendance.has(incident.employeeId);
    if (!linkedSessionClosed && !noActiveWorkSession) continue;
    const basis = linkedSessionClosed ? "LINKED_SESSION_CLOSED" : "NO_ACTIVE_WORK_SESSION";
    await TrackingIncident.updateOne({ id: incident.id }, { $set: {
      status: "RECOVERED",
      recoveredAt: now,
      recoveryEvidence: { reason: "WORK_SESSION_CLOSED", basis, reconciledAt: now.toISOString() },
      lastObservedAt: now,
    } });
    recovered += 1;
  }
  return recovered;
}

/**
 * Only lost location access is worth a pop-up, judged by what the phone itself
 * reported. Missing internet or a battery setting is not an employee's choice.
 */
export function escalationPush(incident: Pick<TrackingIncidentRecord, "type" | "evidence">, name?: string | null) {
  const { locationServicesEnabled, foregroundPermission } = incident.evidence ?? {};
  return incident.type !== "SYNC_INTERRUPTION" && (locationServicesEnabled === false || foregroundPermission === false)
    ? { body: `${name || "An employee"} is checked in, but Location has been off for over 10 minutes.` }
    : false as const;
}

export async function escalateOpenTrackingIncidents(now = new Date()) {
  const candidates = await TrackingIncident.find({ status: { $in: ["OPEN", "ACKNOWLEDGED"] }, escalatedAt: null }).lean<TrackingIncidentRecord[]>();
  const due = candidates.filter((incident) => shouldEscalateIncident(incident, now));
  if (!due.length) return 0;
  const superAdminIds = await User.find({ status: "ACTIVE", $or: [{ role: "SUPER_ADMIN" }, { roleKey: "SUPER_ADMIN" }] }).distinct("id");
  let escalated = 0;
  for (const incident of due) {
    const notificationExists = await Notification.exists({ entityType: "TRACKING_INCIDENT_ESCALATED", entityId: incident.id });
    if (!notificationExists && superAdminIds.length) {
      const employee = await User.findOne({ id: incident.employeeId }).select("name employeeId email").lean<{ name: string; employeeId: string; email: string } | null>();
      await notifyUsers(superAdminIds.filter((id) => id !== incident.employeeId), {
        type: "TRACKING_INCIDENT_ESCALATED",
        title: "Work-session incident requires review",
        message: `${employee?.name || incident.employeeId} (${employee?.employeeId || employee?.email || incident.employeeId}) has an unresolved ${incident.type.toLowerCase().replaceAll("_", " ")} incident. Started ${new Date(incident.startedAt).toISOString()}; latest evidence ${new Date(incident.lastObservedAt).toISOString()}. Cause: ${incident.summary}`,
        priority: "CRITICAL",
        actionUrl: `/?view=locations&employeeId=${encodeURIComponent(incident.employeeId)}`,
        entityType: "TRACKING_INCIDENT_ESCALATED",
        entityId: incident.id,
        push: escalationPush(incident, employee?.name),
      });
    }
    await TrackingIncident.updateOne({ id: incident.id }, { $set: { escalatedAt: now } });
    await audit({
      actorUserId: incident.employeeId,
      action: "TRACKING_INCIDENT_ESCALATED",
      entityType: "TRACKING_INCIDENT",
      entityId: incident.id,
      detail: `Incident remained unresolved beyond ${config.trackingIncidentEscalationSeconds}s and was escalated for operational review.`,
      metadata: { episodeKey: incident.episodeKey, reasonCode: incident.reasonCode, evidence: incident.evidence },
    });
    escalated += 1;
  }
  return escalated;
}
