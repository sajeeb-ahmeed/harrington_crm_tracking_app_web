import { randomUUID } from "node:crypto";
import { ActivityLog, AttendanceSession, Client, User, Visit } from "@/db/models";
import { withTransaction } from "@/db/mysql";
import { apiError } from "@/lib/api";
import { getActor, requirePermission } from "@/lib/auth";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";
import { businessDate } from "@/lib/geo";
import { configuredBusinessTimeZone } from "@/lib/domain/business-time";
import { normalizeRole, PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { VisitStartBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";

export const runtime = "nodejs";

function isDuplicateKey(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: string | number; errno?: number };
  return value.code === "ER_DUP_ENTRY" || value.code === 1062 || value.errno === 1062;
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.VISITS_CREATE);
    const body = await parseJsonBody(request, VisitStartBody);
    const userId = actor.dataScope === "SELF" ? actor.id : body.userId || actor.id;
    if (userId !== actor.id) {
      return Response.json({ error: "A verified visit can be started only by the representative physically holding this device." }, { status: 403 });
    }
    const scopedIds = await scopedEmployeeIds(actor);
    if (actor.dataScope !== "ORGANIZATION" && !scopedIds.includes(userId)) {
      return Response.json({ error: "Representative is outside your authorized scope." }, { status: 403 });
    }
    const [representative, client, attendance, existing] = await Promise.all([
      User.findOne({ id: userId, status: "ACTIVE" }).lean(),
      Client.findOne({ id: body.clientId, status: "ACTIVE" }).lean(),
      AttendanceSession.findOne({ employeeId: userId, status: "OPEN" }).lean(),
      Visit.findOne({ userId, status: "IN_PROGRESS" }).lean(),
    ]);
    if (!representative || !["ADMIN", "SALES_USER", "SALES_MANAGER"].includes(normalizeRole(representative.roleKey || representative.role))) {
      return Response.json({ error: "Choose an active authorized sales representative." }, { status: 400 });
    }
    if (!client) return Response.json({ error: "Active client not found." }, { status: 404 });
    if (actor.dataScope === "SELF" && client.ownerUserId !== actor.id) {
      return Response.json({ error: "You can start visits only for your assigned clients." }, { status: 403 });
    }
    if (!attendance) return Response.json({ error: "Check in before starting a client visit." }, { status: 409 });
    if (existing) return Response.json({ error: "Finish or cancel the current in-progress visit before starting another." }, { status: 409 });

    const id = randomUUID();
    const startedAt = new Date(body.location.capturedAt);
    const timeZone = await configuredBusinessTimeZone();
    let checkpoint: Awaited<ReturnType<typeof writeCheckpoint>> | null = null;
    await withTransaction(async (session) => {
      if (body.setClientCoordinates && client.latitude == null && client.longitude == null && body.location.accuracy <= 50) {
        await Client.updateOne({ id: client.id }, { $set: {
          latitude: body.location.latitude,
          longitude: body.location.longitude,
          coordinatesSetAt: startedAt,
          coordinatesSetBy: actor.id,
        } }, { session });
        client.latitude = body.location.latitude;
        client.longitude = body.location.longitude;
      }
      await Visit.create([{
        id,
        clientId: client.id,
        userId,
        visitDate: businessDate(startedAt, timeZone),
        title: `Visit to ${client.businessName}`,
        purpose: "Client visit in progress",
        outcome: "In progress",
        products: "To be recorded",
        notes: "",
        visitedWithCatalog: false,
        catalogAction: "NONE",
        catalogType: null,
        catalogCode: null,
        catalogReceiver: null,
        catalogDistributionNote: null,
        catalogDistributedAt: null,
        nextAction: null,
        followUpDate: null,
        followUpStatus: null,
        followUpCompletedAt: null,
        followUpCompletionNote: null,
        status: "IN_PROGRESS",
        startedAt,
        endedAt: null,
        dwellMinutes: null,
        location: client.location,
      }], { session });
      checkpoint = await writeCheckpoint({
        employeeId: userId,
        source: "VISIT_START",
        visitId: id,
        attendanceSessionId: attendance.id,
        trackingSessionId: attendance.trackingSessionId,
        location: body.location,
        client,
        userAgent: request.headers.get("user-agent") || "",
      });
      await ActivityLog.create([{
        id: randomUUID(),
        actorUserId: actor.id,
        action: "VISIT_STARTED",
        entityType: "visit",
        entityId: id,
        detail: `Started visit at ${client.businessName} with ${checkpoint.verification.toLowerCase()} location evidence.`,
      }], { session });
    });
    return Response.json({ visit: { id, status: "IN_PROGRESS", startedAt }, checkpoint }, { status: 201 });
  } catch (error) {
    if (isDuplicateKey(error)) {
      return Response.json({ error: "An in-progress visit was already started for this representative. Refresh before trying again." }, { status: 409 });
    }
    return apiError(error);
  }
}
