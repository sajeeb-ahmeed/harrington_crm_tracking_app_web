import { TrackingIncident, User, type TrackingIncidentRecord } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { emitRealtime } from "@/lib/realtime";
import { jsonError, requestIp } from "@/lib/request";
import { TrackingIncidentActionBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";
import { incidentResponseState } from "@/lib/domain/tracking-incidents";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.LOCATION_VIEW);
    const scope = await scopedEmployeeIds(actor);
    const url = new URL(request.url);
    const status = String(url.searchParams.get("status") || "ACTIVE").toUpperCase();
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const filter: Record<string, unknown> = { employeeId: { $in: scope } };
    if (status === "ACTIVE") filter.status = { $in: ["OPEN", "ACKNOWLEDGED"] };
    else if (["OPEN", "ACKNOWLEDGED", "RECOVERED"].includes(status)) filter.status = status;
    const [incidents, allScoped] = await Promise.all([
      TrackingIncident.find(filter).sort({ lastObservedAt: -1 }).limit(limit).lean<TrackingIncidentRecord[]>(),
      TrackingIncident.find({ employeeId: { $in: scope } }).lean<TrackingIncidentRecord[]>(),
    ]);
    const employeeIds = [...new Set(incidents.map((incident) => incident.employeeId))];
    const ownerIds = [...new Set(incidents.map((incident) => incident.acknowledgedBy).filter((id): id is string => Boolean(id)))];
    const [employees, owners] = await Promise.all([
      User.find({ id: { $in: employeeIds } }).select("id name employeeId email photoKey designation department").lean<Array<{ id: string; name: string; employeeId: string; email: string; photoKey: string | null; designation: string; department: string }>>(),
      ownerIds.length ? User.find({ id: { $in: ownerIds } }).select("id name employeeId").lean<Array<{ id: string; name: string; employeeId: string }>>() : Promise.resolve([]),
    ]);
    const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
    const ownerById = new Map(owners.map((owner) => [owner.id, owner]));
    const now = new Date();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Response.json({
      incidents: incidents.map((incident) => {
        const response = incidentResponseState(incident, now);
        return { ...incident, employee: employeeById.get(incident.employeeId) ?? null, owner: incident.acknowledgedBy ? ownerById.get(incident.acknowledgedBy) ?? null : null, responseDueAt: response.dueAt, responseMinutes: response.minutes, overdue: response.overdue };
      }),
      summary: {
        open: allScoped.filter((incident) => incident.status === "OPEN").length,
        acknowledged: allScoped.filter((incident) => incident.status === "ACKNOWLEDGED").length,
        escalated: allScoped.filter((incident) => incident.status !== "RECOVERED" && incident.escalatedAt).length,
        recoveredToday: allScoped.filter((incident) => incident.status === "RECOVERED" && incident.recoveredAt && new Date(incident.recoveredAt).getTime() >= today.getTime()).length,
        overdue: allScoped.filter((incident) => incidentResponseState(incident, now).overdue).length,
      },
    });
  } catch (error) {
    return jsonError(error, "Could not load tracking incidents.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.LOCATION_VIEW);
    const body = await parseJsonBody(request, TrackingIncidentActionBody);
    const incident = await TrackingIncident.findOne({ id: body.incidentId }).lean<TrackingIncidentRecord | null>();
    if (!incident) return Response.json({ error: "Tracking incident was not found." }, { status: 404 });
    const scope = await scopedEmployeeIds(actor);
    if (!scope.includes(incident.employeeId)) return Response.json({ error: "Incident is outside your authorized location scope." }, { status: 403 });
    if (incident.status === "RECOVERED") return Response.json({ error: "Recovered incidents do not need acknowledgement." }, { status: 409 });
    const acknowledgedAt = new Date();
    await TrackingIncident.updateOne({ id: incident.id }, { $set: {
      status: "ACKNOWLEDGED",
      acknowledgedAt,
      acknowledgedBy: actor.id,
      acknowledgementNote: body.note,
    } });
    await audit({
      actorUserId: actor.id,
      action: "TRACKING_INCIDENT_ACKNOWLEDGED",
      entityType: "TRACKING_INCIDENT",
      entityId: incident.id,
      detail: body.note,
      ip: requestIp(request),
      userAgent: request.headers.get("user-agent"),
      metadata: { employeeId: incident.employeeId, reasonCode: incident.reasonCode, episodeKey: incident.episodeKey },
    });
    emitRealtime("tracking:incident", { incidentId: incident.id, employeeId: incident.employeeId, status: "ACKNOWLEDGED", acknowledgedAt }, [`location:${incident.employeeId}`]);
    return Response.json({ ok: true, incident: { ...incident, status: "ACKNOWLEDGED", acknowledgedAt, acknowledgedBy: actor.id, acknowledgementNote: body.note } });
  } catch (error) {
    return jsonError(error, "Could not acknowledge tracking incident.");
  }
}
