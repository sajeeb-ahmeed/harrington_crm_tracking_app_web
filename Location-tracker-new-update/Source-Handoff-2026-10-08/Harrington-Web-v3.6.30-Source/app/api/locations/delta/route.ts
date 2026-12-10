import { AttendanceSession, TrackingSession } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { jsonError } from "@/lib/request";
import { recentLocationRowsForEmployees } from "@/lib/domain/location-store";

export const runtime = "nodejs";

const MAX_CURSOR_AGE_MS = 24 * 60 * 60_000;

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.LOCATION_VIEW);
    const url = new URL(request.url);
    const rawCursor = url.searchParams.get("since") || "";
    const parsedCursor = new Date(rawCursor);
    if (!rawCursor || Number.isNaN(parsedCursor.getTime())) {
      return Response.json({ error: "A valid delta cursor is required." }, { status: 400 });
    }
    const since = new Date(Math.max(parsedCursor.getTime(), Date.now() - MAX_CURSOR_AGE_MS));
    const cursor = new Date();
    const scopedIds = await scopedEmployeeIds(actor);
    const [trackingRows, attendanceChanges, recentPoints] = await Promise.all([
      TrackingSession.find({
        employeeId: { $in: scopedIds },
        status: "ACTIVE",
        lastServerReceiptAt: { $gt: since },
      }).select("id employeeId lastReportedLocation lastHeartbeatAt lastServerReceiptAt lastSequenceNumber contiguousSequenceNumber missingSequenceNumbers lastQuality").lean(),
      AttendanceSession.find({
        employeeId: { $in: scopedIds },
        updatedAt: { $gt: since },
      }).select("employeeId status updatedAt").lean(),
      recentLocationRowsForEmployees(scopedIds, since, 1_001),
    ]);
    const pointsByEmployee = new Map<string, typeof recentPoints>();
    recentPoints.slice(0, 1_000).forEach((point) => {
      const points = pointsByEmployee.get(point.employeeId) ?? [];
      points.push(point);
      pointsByEmployee.set(point.employeeId, points);
    });
    return Response.json({
      cursor: cursor.toISOString(),
      since: since.toISOString(),
      requiresRosterRefresh: attendanceChanges.length > 0,
      routeDeltaTruncated: recentPoints.length > 1_000,
      changedAttendanceEmployeeIds: [...new Set(attendanceChanges.map((row) => row.employeeId))],
      updates: trackingRows
        .filter((row) => Boolean(row.lastReportedLocation))
        .map((row) => ({
          employeeId: row.employeeId,
          latest: row.lastReportedLocation,
          capturedAt: row.lastHeartbeatAt ?? row.lastReportedLocation?.capturedAt ?? null,
          receivedAt: row.lastServerReceiptAt ?? null,
          quality: row.lastQuality ?? null,
          sequence: {
            highestReceived: row.lastSequenceNumber ?? null,
            contiguousAcknowledged: row.contiguousSequenceNumber ?? row.lastSequenceNumber ?? null,
            missingCount: row.missingSequenceNumbers?.length ?? 0,
          },
          points: pointsByEmployee.get(row.employeeId) ?? [],
        })),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(error, "Could not recover live location changes.");
  }
}
