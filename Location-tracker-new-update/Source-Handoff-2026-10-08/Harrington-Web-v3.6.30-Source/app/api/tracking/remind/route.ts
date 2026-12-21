import { AttendanceSession, LocationDevice, Notification, PushDevice, User } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { createNotification } from "@/lib/notify";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { jsonError, requestIp } from "@/lib/request";
import { DeviceDiagnosticBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";

export const runtime = "nodejs";

const REPEAT_AFTER_MS = 60_000;

/** An administrator asks one checked-in employee to turn Location back on. */
export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.LOCATION_VIEW);
    const { employeeId } = await parseJsonBody(request, DeviceDiagnosticBody);
    const scope = await scopedEmployeeIds(actor);
    if (!scope.includes(employeeId)) return Response.json({ error: "Employee is outside your authorized device scope." }, { status: 403 });
    const [employee, attendance] = await Promise.all([
      User.findOne({ id: employeeId, status: "ACTIVE" }).select("name").lean<{ name: string } | null>(),
      AttendanceSession.findOne({ employeeId, status: "OPEN" }).lean(),
    ]);
    if (!employee) return Response.json({ error: "Employee was not found." }, { status: 404 });
    if (!attendance) return Response.json({ error: `${employee.name} is not checked in.` }, { status: 409 });
    if (await Notification.exists({ userId: employeeId, type: "LOCATION_REMINDER", createdAt: { $gte: new Date(Date.now() - REPEAT_AFTER_MS) } })) {
      return Response.json({ error: `${employee.name} was reminded less than a minute ago.` }, { status: 429 });
    }
    const [device, pushDevices] = await Promise.all([
      LocationDevice.findOne({ employeeId, ...(attendance.deviceId ? { deviceId: attendance.deviceId } : {}) }).sort({ lastSeenAt: -1 }).lean(),
      PushDevice.countDocuments({ userId: employeeId, enabled: true }),
    ]);
    if (!device || (device.locationServicesEnabled && device.foregroundPermission)) {
      return Response.json({ error: `${employee.name}'s phone has Location on, so no reminder is needed.` }, { status: 409 });
    }
    await createNotification({
      userId: employeeId,
      type: "LOCATION_REMINDER",
      title: "Turn on Location now",
      message: "Your manager cannot see your work because Location is off. Location চালু করুন।",
      priority: "HIGH",
      entityType: "LOCATION_REMINDER",
      entityId: attendance.id,
      push: { channelId: "operations", ttlSeconds: 15 * 60 },
    });
    await audit({
      actorUserId: actor.id, action: "LOCATION_REMINDER_SENT", entityType: "ATTENDANCE", entityId: attendance.id,
      detail: `Reminded ${employee.name} to restore work-session location.`,
      ip: requestIp(request), userAgent: request.headers.get("user-agent"),
    });
    // Say honestly whether a pop-up can reach the phone at all.
    return Response.json({ ok: true, popUp: pushDevices > 0 });
  } catch (error) {
    return jsonError(error, "Could not send the reminder.");
  }
}
