import { Notification, User } from "@/db/models";
import { audit } from "@/lib/audit";
import { notifyUsers } from "@/lib/notify";

const REVIEW_FLAGS = new Set(["MOCK_LOCATION_REPORTED", "IMPLIED_SPEED_OVER_120_KMH", "DEVICE_CLOCK_AHEAD"]);

export async function recordTrackingAnomaly(input: {
  employeeId: string;
  employeeName: string;
  employeeReference: string;
  trackingSessionId: string;
  deviceId: string;
  flags: string[];
  point: { latitude: number; longitude: number; accuracy: number; capturedAt: Date };
}) {
  const flags = input.flags.filter((flag) => REVIEW_FLAGS.has(flag));
  if (!flags.length) return false;
  const incidentId = `${input.trackingSessionId}:${flags.sort().join("+")}`;
  if (await Notification.exists({ entityType: "TRACKING_ANOMALY_REVIEW", entityId: incidentId })) return false;
  const administratorIds = (await User.find({
    status: "ACTIVE",
    $or: [
      { role: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
      { roleKey: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
    ],
  }).distinct("id")).filter((id) => id !== input.employeeId);
  if (administratorIds.length) {
    await notifyUsers(administratorIds, {
      type: "TRACKING_ANOMALY_REVIEW",
      title: "Work-session evidence needs review",
      message: `${input.employeeName} (${input.employeeReference}) produced a location signal marked ${flags.join(", ")}. Device ${input.deviceId}; ${input.point.latitude.toFixed(6)}, ${input.point.longitude.toFixed(6)} ±${Math.round(input.point.accuracy)}m at ${input.point.capturedAt.toISOString()}. This is an evidence flag, not an automatic misconduct finding.`,
      priority: "HIGH",
      actionUrl: `/?view=locations&employeeId=${encodeURIComponent(input.employeeId)}`,
      entityType: "TRACKING_ANOMALY_REVIEW",
      push: false,
      entityId: incidentId,
    });
  }
  await audit({
    actorUserId: input.employeeId,
    action: "TRACKING_ANOMALY_RECORDED",
    entityType: "TRACKING_SESSION",
    entityId: input.trackingSessionId,
    detail: `Location evidence requires review: ${flags.join(", ")}.`,
    metadata: { ...input, point: { ...input.point, capturedAt: input.point.capturedAt.toISOString() }, administratorRecipients: administratorIds.length },
  });
  return true;
}
