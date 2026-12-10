import { AttendanceSession, LocationDevice } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { assessDeviceReliability } from "@/lib/domain/device-reliability";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { jsonError, requestIp } from "@/lib/request";
import { DeviceDiagnosticBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.LOCATION_VIEW);
    const body = await parseJsonBody(request, DeviceDiagnosticBody);
    const scope = await scopedEmployeeIds(actor);
    if (!scope.includes(body.employeeId)) return Response.json({ error: "Employee is outside your authorized device scope." }, { status: 403 });
    const attendance = await AttendanceSession.findOne({ employeeId: body.employeeId, status: "OPEN" }).lean();
    const devices = await LocationDevice.find({ employeeId: body.employeeId }).sort({ lastSeenAt: -1 }).lean();
    const device = attendance?.deviceId
      ? devices.find((item) => item.deviceId === attendance.deviceId) ?? devices[0] ?? null
      : devices[0] ?? null;
    const reliability = assessDeviceReliability({ checkedIn: Boolean(attendance), device });
    await audit({
      actorUserId: actor.id,
      action: "DEVICE_RELIABILITY_REVIEWED",
      entityType: "LOCATION_DEVICE",
      entityId: device?.deviceId || body.employeeId,
      detail: `Reviewed current server evidence for ${body.employeeId}; result ${reliability.status}, score ${reliability.score}.`,
      dedupeWindowMs: 60_000,
      ip: requestIp(request),
      userAgent: request.headers.get("user-agent"),
      metadata: { employeeId: body.employeeId, deviceId: device?.deviceId ?? null, status: reliability.status, score: reliability.score },
    });
    return Response.json({ reliability, device: device ? { deviceId: device.deviceId, lastServerReceiptAt: device.lastServerReceiptAt ?? device.lastSeenAt } : null });
  } catch (error) {
    return jsonError(error, "Could not run the device evidence check.");
  }
}
