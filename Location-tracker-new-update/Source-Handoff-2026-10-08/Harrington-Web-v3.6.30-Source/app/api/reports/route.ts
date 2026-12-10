import { AttendanceSession, CatalogAllocation, CatalogRequest, Client, Task, User, Visit } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { countLocationRows } from "@/lib/domain/location-store";
import { PERMISSIONS, normalizeRole, scopedEmployeeIds } from "@/lib/permissions";
import { apiError } from "@/lib/api";
import { attendanceDurationWithinRange } from "@/lib/domain/attendance-duration";
import { businessBoundary, businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";

export const runtime = "nodejs";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.REPORTS_VIEW);
    const scopedIds = await scopedEmployeeIds(actor, { includeInactive: true });
    const url = new URL(request.url);
    const timeZone = await configuredBusinessTimeZone();
    const currentYear = Number(businessDateInZone(new Date(), timeZone).slice(0, 4));
    const rawYear = Number(url.searchParams.get("year") ?? currentYear);
    const year = Number.isInteger(rawYear) && rawYear >= 2020 && rawYear <= currentYear ? rawYear : currentYear;
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const visitFilter: Record<string, unknown> = { visitDate: { $gte: from, $lte: to }, status: { $ne: "CANCELLED" } };
    const isSelfScope = actor.dataScope === "SELF";
    const isTeamScope = actor.dataScope === "TEAM";
    const visibleUserIds: string[] | null = isSelfScope ? [actor.id] : isTeamScope ? scopedIds : null;
    if (isSelfScope) visitFilter.userId = actor.id;
    else if (isTeamScope) visitFilter.userId = { $in: scopedIds };

    const clientFilter: Record<string, unknown> = isSelfScope
      ? { ownerUserId: actor.id, status: "ACTIVE" }
      : isTeamScope
        ? { ownerUserId: { $in: scopedIds }, status: "ACTIVE" }
        : { status: "ACTIVE" };
    const catalogFilter: Record<string, unknown> = {
      createdAt: { $gte: businessBoundary(from, false, timeZone), $lte: businessBoundary(to, true, timeZone) },
      ...(isSelfScope ? { requestedBy: actor.id } : isTeamScope ? { requestedBy: { $in: scopedIds } } : {}),
    };

    const [visitRows, allClients, allUsers, catalogs] = await Promise.all([
      Visit.find(visitFilter).sort({ visitDate: 1, createdAt: 1 }).lean(),
      Client.find(clientFilter).lean(),
      visibleUserIds ? User.find({ id: { $in: visibleUserIds } }).lean() : User.find().lean(),
      CatalogRequest.find(catalogFilter).lean(),
    ]);
    const allocations = await CatalogAllocation.find({ clientId: { $in: allClients.map((client) => client.id) } }).lean();

    const clientMap = new Map(allClients.map((client) => [client.id, client]));
    const activeClientIds = new Set(allClients.map((client) => client.id));
    const activeCatalogs = catalogs.filter((catalog) => activeClientIds.has(catalog.clientId));
    const userMap = new Map(allUsers.map((user) => [user.id, user]));
    const allocationMap = new Map(allocations.map((allocation) => [allocation.clientId, allocation.catalogCode]));
    const visits = visitRows.filter((visit) => activeClientIds.has(visit.clientId)).map((visit) => {
      const client = clientMap.get(visit.clientId);
      const catalogAction = visit.catalogAction ?? (visit.catalogCode ? "DISTRIBUTED" : visit.visitedWithCatalog ? "PRESENTED" : "NONE");
      return ({
      id: visit.id,
      title: visit.title || visit.purpose,
      visitDate: visit.visitDate,
      month: Number(visit.visitDate.slice(5, 7)) - 1,
      clientId: visit.clientId,
      clientName: clientMap.get(visit.clientId)?.businessName ?? "Unknown client",
      userId: visit.userId,
      userName: userMap.get(visit.userId)?.name ?? "Unknown representative",
      userRole: normalizeRole(userMap.get(visit.userId)?.roleKey || userMap.get(visit.userId)?.role || "SALES_USER"),
      purpose: visit.purpose,
      outcome: visit.outcome,
      products: visit.products,
      location: visit.location,
      status: visit.status,
      progress: progressForStatus(visit.status),
      notes: visit.notes ?? "",
      visitedWithCatalog: visit.visitedWithCatalog ?? catalogAction !== "NONE",
      catalogAction,
      catalogType: visit.catalogType ?? null,
      catalogCode: visit.catalogCode ?? null,
      catalogReceiver: visit.catalogReceiver ?? null,
      catalogDistributionNote: visit.catalogDistributionNote ?? null,
      catalogDistributedAt: visit.catalogDistributedAt?.toISOString() ?? null,
      clientCurrentCatalogCode: allocationMap.get(visit.clientId) ?? null,
      nextAction: visit.nextAction ?? null,
      followUpDate: visit.followUpDate ?? null,
      followUpStatus: visit.followUpStatus ?? null,
      followUpCompletedAt: visit.followUpCompletedAt?.toISOString() ?? null,
      followUpCompletionNote: visit.followUpCompletionNote ?? null,
      createdAt: visit.createdAt.toISOString(),
      updatedAt: visit.updatedAt.toISOString(),
      client: client ? {
        businessName: client.businessName,
        contactName: client.contactName,
        contactDesignation: client.contactDesignation ?? "",
        email: client.email,
        phone: client.phone,
        location: client.location,
        address: client.address,
        businessType: client.businessType ?? "",
        clientType: client.clientType,
        website: client.website ?? "",
        ownerUserId: client.ownerUserId,
        status: client.status,
        currentCatalogCode: allocationMap.get(visit.clientId) ?? null,
      } : null,
    });
    });

    const months = MONTHS.map((label, month) => {
      const monthVisits = visits.filter((visit) => visit.month === month);
      const repMap = new Map<string, { userId: string; name: string; total: number; completed: number; planned: number; inProgress: number; followUp: number; cancelled: number }>();
      for (const visit of monthVisits) {
        const current = repMap.get(visit.userId) ?? { userId: visit.userId, name: visit.userName, total: 0, completed: 0, planned: 0, inProgress: 0, followUp: 0, cancelled: 0 };
        current.total += 1;
        if (visit.status === "COMPLETED") current.completed += 1;
        else if (visit.status === "PLANNED") current.planned += 1;
        else if (visit.status === "IN_PROGRESS") current.inProgress += 1;
        else if (visit.status === "FOLLOW_UP") current.followUp += 1;
        else if (visit.status === "CANCELLED") current.cancelled += 1;
        repMap.set(visit.userId, current);
      }
      const completed = monthVisits.filter((visit) => visit.status === "COMPLETED").length;
      const planned = monthVisits.filter((visit) => visit.status === "PLANNED").length;
      const inProgress = monthVisits.filter((visit) => visit.status === "IN_PROGRESS").length;
      const followUp = monthVisits.filter((visit) => visit.status === "FOLLOW_UP").length;
      const cancelled = monthVisits.filter((visit) => visit.status === "CANCELLED").length;
      const actionable = Math.max(monthVisits.length - cancelled, 0);
      return {
        month,
        label,
        total: monthVisits.length,
        completed,
        planned,
        inProgress,
        followUp,
        cancelled,
        completionRate: actionable ? Math.round((completed / actionable) * 100) : 0,
        representatives: [...repMap.values()]
          .map((rep) => ({ ...rep, completionRate: Math.max(rep.total - rep.cancelled, 0) ? Math.round((rep.completed / Math.max(rep.total - rep.cancelled, 1)) * 100) : 0 }))
          .sort((a, b) => b.total - a.total || b.completed - a.completed),
        visits: monthVisits,
      };
    });

    const completed = visits.filter((visit) => visit.status === "COMPLETED").length;
    const planned = visits.filter((visit) => visit.status === "PLANNED").length;
    const inProgress = visits.filter((visit) => visit.status === "IN_PROGRESS").length;
    const followUp = visits.filter((visit) => visit.status === "FOLLOW_UP").length;
    const cancelled = visits.filter((visit) => visit.status === "CANCELLED").length;
    const issued = activeCatalogs.filter((item) => ["ISSUED", "REPLACEMENT_ISSUED"].includes(item.status)).length;
    const duplicateControls = activeCatalogs.filter((item) => ["BLOCKED", "HOLD", "CONFIRMED_DUPLICATE"].includes(item.status)).length;
    const catalogVisits = visits.filter((visit) => visit.visitedWithCatalog).length;
    const catalogDistributions = visits.filter((visit) => visit.catalogAction === "DISTRIBUTED").length;
    const reportUserIds = visibleUserIds ?? await User.find({ status: "ACTIVE" }).distinct("id");
    const rangeStart = businessBoundary(from, false, timeZone);
    const rangeEnd = businessBoundary(to, true, timeZone);
    const [attendanceRows, completedTasks, overdueTasks, locationPoints] = await Promise.all([
      AttendanceSession.find({ employeeId: { $in: reportUserIds }, checkInTime: { $lte: rangeEnd }, $or: [{ checkOutTime: null }, { checkOutTime: { $gte: rangeStart } }] }).lean(),
      Task.countDocuments({ assignedTo: { $in: reportUserIds }, status: "DONE", completedAt: { $gte: rangeStart, $lte: rangeEnd } }),
      Task.countDocuments({ assignedTo: { $in: reportUserIds }, status: { $nin: ["DONE", "CANCELLED"] }, dueDate: { $lt: new Date() } }),
      countLocationRows({ employeeId: { $in: reportUserIds }, capturedAt: { $gte: rangeStart, $lte: rangeEnd } }),
    ]);
    const attendanceSessions = attendanceRows.length;
    const generatedAt = new Date();
    const totalWorkingMinutes = attendanceRows.reduce(
      (total, session) => total + attendanceDurationWithinRange(session, rangeStart, rangeEnd, generatedAt.getTime()),
      0,
    );

    return Response.json({
      year,
      generatedAt: generatedAt.toISOString(),
      totals: {
        visits: visits.length,
        completed,
        planned,
        inProgress,
        followUp,
        cancelled,
        completionRate: visits.length - cancelled > 0 ? Math.round((completed / (visits.length - cancelled)) * 100) : 0,
        clients: allClients.filter((client) => client.status === "ACTIVE").length,
        catalogsIssued: issued,
        duplicateControls,
        catalogVisits,
        catalogDistributions,
      },
      enterprise: { attendanceSessions, totalWorkingMinutes, completedTasks, overdueTasks, locationPoints },
      months,
      visits,
    });
  } catch (error) {
    return apiError(error);
  }
}


export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.REPORTS_EXPORT);
    const body = await request.json() as { dataset?: string; recordCount?: number; year?: number };
    const dataset = String(body.dataset || "operational report").trim().slice(0, 100);
    const recordCount = Math.max(0, Math.min(10_000_000, Number(body.recordCount || 0)));
    await audit({ actorUserId: actor.id, action: "REPORT_EXPORT", entityType: "REPORT", entityId: dataset.toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 100) || "REPORT", detail: `Exported ${recordCount} authorized ${dataset} record(s)${body.year ? ` for ${body.year}` : ""}.`, metadata: { dataset, recordCount, year: body.year || null } });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}

function progressForStatus(status: string): number {
  if (status === "COMPLETED") return 100;
  if (status === "FOLLOW_UP") return 65;
  if (status === "PLANNED") return 25;
  return 0;
}
