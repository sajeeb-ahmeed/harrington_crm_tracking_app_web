import {
  ActivityLog,
  AttendanceSession,
  CatalogRequest,
  Client,
  LeaveRequest,
  Notification,
  Task,
  User,
  Visit,
} from "@/db/models";
import { getActor, hasPermission } from "@/lib/auth";
import { PERMISSIONS, normalizeRole, scopedEmployeeIds } from "@/lib/permissions";
import { jsonError } from "@/lib/request";
import { operationalIssueCount } from "@/lib/domain/operational-issues";
import { businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";
import { countDistinctLocatedEmployees } from "@/lib/domain/location-store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    const scopedIds = await scopedEmployeeIds(actor);
    const isOrganizationWide = actor.dataScope === "ORGANIZATION";
    const ownOnly = actor.dataScope === "SELF";
    const teamScope = actor.dataScope === "TEAM";
    const fieldIds = isOrganizationWide
      ? await User.find({ status: "ACTIVE", $or: [{ role: { $in: ["SALES_USER", "USER", "SALES_MANAGER", "ADMIN"] } }, { roleKey: { $in: ["SALES_USER", "USER", "SALES_MANAGER", "ADMIN"] } }] }).distinct("id")
      : scopedIds;
    const canClients = hasPermission(actor, PERMISSIONS.CLIENTS_VIEW);
    const canVisits = hasPermission(actor, PERMISSIONS.VISITS_VIEW);
    const canCatalogs = hasPermission(actor, PERMISSIONS.CATALOGS_VIEW);
    const canAttendance = hasPermission(actor, PERMISSIONS.ATTENDANCE_VIEW);
    const canTasks = hasPermission(actor, PERMISSIONS.TASKS_VIEW);
    const activeClientScope: Record<string, unknown> = ownOnly ? { ownerUserId: actor.id, status: "ACTIVE" } : teamScope ? { ownerUserId: { $in: scopedIds }, status: "ACTIVE" } : { status: "ACTIVE" };
    const clientFilter: Record<string, unknown> = canClients ? activeClientScope : { id: "__none__" };
    const visitFilter: Record<string, unknown> = !canVisits ? { id: "__none__" } : ownOnly ? { userId: actor.id, status: { $ne: "CANCELLED" } } : teamScope ? { userId: { $in: scopedIds }, status: { $ne: "CANCELLED" } } : { status: { $ne: "CANCELLED" } };
    const activeClientIds = canVisits || canCatalogs ? await Client.find(activeClientScope).distinct("id") : [];
    if (canVisits) visitFilter.clientId = { $in: activeClientIds };
    const requestFilter: Record<string, unknown> = !canCatalogs ? { id: "__none__" } : { ...(ownOnly ? { requestedBy: actor.id } : teamScope ? { requestedBy: { $in: scopedIds } } : {}), clientId: { $in: activeClientIds } };
    const businessTimeZone = await configuredBusinessTimeZone();
    const today = businessDateInZone(new Date(), businessTimeZone);
    const monthStart = `${today.slice(0, 7)}-01`;
    const addCalendarDays = (date: string, days: number) => {
      const cursor = new Date(`${date}T12:00:00Z`);
      cursor.setUTCDate(cursor.getUTCDate() + days);
      return cursor.toISOString().slice(0, 10);
    };
    const followUpEnd = addCalendarDays(today, 3);
    const openFollowUpFilter = { ...visitFilter, followUpDate: { $ne: null }, status: "FOLLOW_UP", followUpStatus: { $ne: "COMPLETED" } };
    const activeEmployeeFilter = isOrganizationWide ? { status: "ACTIVE" } : { status: "ACTIVE", id: { $in: scopedIds } };
    const taskScope = isOrganizationWide ? {} : { $or: [{ assignedTo: actor.id }, { assignedBy: actor.id }, { assignedTo: { $in: scopedIds } }] };

    const [
      activeUsers, superAdminUsers, adminUsers, salesUsers, clients, visitsMonth, plannedVisits, completedVisits,
      issued, blocked, followUps, overdueFollowUps, activeAttendance, overdueTasks, unreadNotifications,
      trackedEmployees, pendingLeave,
    ] = await Promise.all([
      User.countDocuments(activeEmployeeFilter),
      User.countDocuments({ ...activeEmployeeFilter, $or: [{ role: "SUPER_ADMIN" }, { roleKey: "SUPER_ADMIN" }] }),
      User.countDocuments({ ...activeEmployeeFilter, $or: [{ role: "ADMIN" }, { roleKey: "ADMIN" }] }),
      User.countDocuments({ ...activeEmployeeFilter, $or: [{ role: { $in: ["SALES_USER", "USER"] } }, { roleKey: { $in: ["SALES_USER", "USER"] } }] }),
      Client.countDocuments(clientFilter),
      Visit.countDocuments({ ...visitFilter, visitDate: { $gte: monthStart } }),
      Visit.countDocuments({ ...visitFilter, status: "PLANNED", visitDate: { $gte: today } }),
      Visit.countDocuments({ ...visitFilter, status: "COMPLETED", visitDate: { $gte: monthStart } }),
      CatalogRequest.countDocuments({ ...requestFilter, status: { $in: ["ISSUED", "REPLACEMENT_ISSUED"] } }),
      CatalogRequest.countDocuments({ ...requestFilter, status: { $in: ["BLOCKED", "HOLD"] } }),
      Visit.countDocuments({ ...openFollowUpFilter, followUpDate: { $ne: null, $lte: followUpEnd } }),
      Visit.countDocuments({ ...openFollowUpFilter, followUpDate: { $ne: null, $lt: today } }),
      canAttendance ? AttendanceSession.countDocuments({ employeeId: { $in: scopedIds }, status: "OPEN" }) : 0,
      canTasks ? Task.countDocuments({ ...taskScope, status: { $nin: ["DONE", "CANCELLED"] }, dueDate: { $lt: new Date() } }) : 0,
      Notification.countDocuments({ userId: actor.id, readAt: null }),
      hasPermission(actor, PERMISSIONS.LOCATION_VIEW) ? countDistinctLocatedEmployees(fieldIds, new Date(Date.now() - 5 * 60_000)) : 0,
      hasPermission(actor, PERMISSIONS.HR_VIEW) ? LeaveRequest.countDocuments({ userId: { $in: scopedIds }, status: "PENDING" }) : LeaveRequest.countDocuments({ userId: actor.id, status: "PENDING" }),
    ]);

    const profileFields = [actor.name, actor.phone, actor.location, actor.territory, actor.designation, actor.department, actor.about, actor.bio, actor.photoKey];
    const profileCompletion = Math.round((profileFields.filter(Boolean).length / profileFields.length) * 100);
    const trendDays = Array.from({ length: 7 }, (_, index) => addCalendarDays(today, -(6 - index)));
    const trendRows = canVisits
      ? await Visit.find({ ...visitFilter, visitDate: { $in: trendDays } })
          .select("visitDate status")
          .lean()
      : [];
    const trendMap = new Map(
      trendDays.map((day) => [
        day,
        { count: 0, completed: 0, planned: 0 },
      ]),
    );
    trendRows.forEach((visit) => {
      const bucket = trendMap.get(visit.visitDate);
      if (!bucket) return;
      bucket.count += 1;
      if (visit.status === "COMPLETED") bucket.completed += 1;
      if (visit.status === "PLANNED") bucket.planned += 1;
    });

    const activityFilter = isOrganizationWide ? {} : { actorUserId: { $in: scopedIds } };
    const activitiesRaw = await ActivityLog.find(activityFilter).sort({ createdAt: -1 }).limit(14).lean();
    const actorIds = [...new Set(activitiesRaw.map((item) => item.actorUserId))];
    const activityUsers = await User.find({ id: { $in: actorIds } }).lean();
    const activityUserMap = new Map(activityUsers.map((item) => [item.id, item]));
    const activities = activitiesRaw.map((item) => {
      const user = activityUserMap.get(item.actorUserId);
      return { id: item.id, action: item.action, detail: item.detail, createdAt: item.createdAt.toISOString(), actorName: user?.name ?? "System", actorRole: normalizeRole(user?.roleKey || user?.role || "ADMIN") };
    });

    const attentionRaw = canCatalogs ? await CatalogRequest.find({ ...requestFilter, status: { $in: ["BLOCKED", "HOLD"] } }).sort({ createdAt: -1 }).limit(6).lean() : [];
    const attentionClientIds = [...new Set(attentionRaw.map((item) => item.clientId))];
    const attentionUserIds = [...new Set(attentionRaw.map((item) => item.requestedBy))];
    const [attentionClients, attentionUsers] = await Promise.all([Client.find({ id: { $in: attentionClientIds } }).lean(), User.find({ id: { $in: attentionUserIds } }).lean()]);
    const attentionClientMap = new Map(attentionClients.map((item) => [item.id, item.businessName]));
    const attentionUserMap = new Map(attentionUsers.map((item) => [item.id, item.name]));
    const attention = attentionRaw.map((item) => ({ id: item.id, reference: item.reference, status: item.status, reason: item.duplicateReason, createdAt: item.createdAt.toISOString(), clientName: attentionClientMap.get(item.clientId) ?? "Unknown client", requestedBy: attentionUserMap.get(item.requestedBy) ?? "Unknown user" }));
    const overdueTaskAttention = canTasks
      ? (await Task.find({
          ...taskScope,
          status: { $nin: ["DONE", "CANCELLED"] },
          dueDate: { $lt: new Date() },
        }).sort({ dueDate: 1 }).limit(4).lean()).map((item) => ({
          id: item.id,
          title: item.title,
          status: item.status,
          priority: item.priority,
          progress: item.progress,
          dueDate: item.dueDate?.toISOString() ?? null,
        }))
      : [];

    let team: { id: string; name: string; role: ReturnType<typeof normalizeRole>; photoKey: string | null; location: string; visits: number; clients: number; followUps: number }[] = [];
    if (hasPermission(actor, PERMISSIONS.USERS_VIEW)) {
      const teamUsers = await User.find({ id: { $in: fieldIds, $ne: actor.id }, status: "ACTIVE" }).lean();
      const teamIds = teamUsers.map((user) => user.id);
      const [visitCounts, clientCounts, followUpCounts] = await Promise.all([
        Visit.aggregate<{ _id: string; count: number }>([
          { $match: { userId: { $in: teamIds }, status: { $ne: "CANCELLED" }, visitDate: { $gte: monthStart } } },
          { $group: { _id: "$userId", count: { $sum: 1 } } },
        ]),
        Client.aggregate<{ _id: string; count: number }>([
          { $match: { ownerUserId: { $in: teamIds }, status: "ACTIVE" } },
          { $group: { _id: "$ownerUserId", count: { $sum: 1 } } },
        ]),
        Visit.aggregate<{ _id: string; count: number }>([
          { $match: { userId: { $in: teamIds }, status: "FOLLOW_UP", followUpStatus: { $ne: "COMPLETED" } } },
          { $group: { _id: "$userId", count: { $sum: 1 } } },
        ]),
      ]);
      const visitsByUser = new Map(visitCounts.map((row) => [row._id, row.count]));
      const clientsByUser = new Map(clientCounts.map((row) => [row._id, row.count]));
      const followUpsByUser = new Map(followUpCounts.map((row) => [row._id, row.count]));
      team = teamUsers.map((user) => ({
        id: user.id,
        name: user.name,
        role: normalizeRole(user.roleKey || user.role),
        photoKey: user.photoKey ?? null,
        location: user.location,
        visits: visitsByUser.get(user.id) ?? 0,
        clients: clientsByUser.get(user.id) ?? 0,
        followUps: followUpsByUser.get(user.id) ?? 0,
      }));
      team.sort((a, b) => b.visits - a.visits || b.clients - a.clients || a.name.localeCompare(b.name));
    }

    const upcomingRaw = canVisits ? await Visit.find({ ...visitFilter, visitDate: { $gte: today } }).sort({ visitDate: 1 }).limit(6).lean() : [];
    const upcomingClientIds = [...new Set(upcomingRaw.map((item) => item.clientId))];
    const upcomingUserIds = [...new Set(upcomingRaw.map((item) => item.userId))];
    const [upcomingClients, upcomingUsers] = await Promise.all([Client.find({ id: { $in: upcomingClientIds } }).lean(), User.find({ id: { $in: upcomingUserIds } }).lean()]);
    const upcomingClientMap = new Map(upcomingClients.map((item) => [item.id, item]));
    const upcomingUserMap = new Map(upcomingUsers.map((item) => [item.id, item.name]));
    const upcoming = upcomingRaw.map((item) => {
      const client = upcomingClientMap.get(item.clientId);
      const catalogAction = item.catalogAction ?? (item.catalogCode ? "DISTRIBUTED" : item.visitedWithCatalog ? "PRESENTED" : "NONE");
      return {
        id: item.id, visitDate: item.visitDate, title: item.title || item.purpose, purpose: item.purpose, location: item.location, status: item.status,
        progress: item.status === "COMPLETED" ? 100 : item.status === "FOLLOW_UP" ? 65 : item.status === "PLANNED" ? 25 : 0,
        outcome: item.outcome, products: item.products, notes: item.notes, visitedWithCatalog: item.visitedWithCatalog ?? catalogAction !== "NONE",
        catalogAction, catalogType: item.catalogType ?? null, catalogCode: item.catalogCode ?? null, catalogReceiver: item.catalogReceiver ?? null,
        catalogDistributionNote: item.catalogDistributionNote ?? null, catalogDistributedAt: item.catalogDistributedAt?.toISOString() ?? null,
        nextAction: item.nextAction ?? null, followUpDate: item.followUpDate ?? null, followUpStatus: item.followUpStatus ?? null,
        clientId: item.clientId, userId: item.userId, clientName: client?.businessName ?? "Unknown client",
        client: client ? { businessName: client.businessName, contactName: client.contactName, contactDesignation: client.contactDesignation ?? "", email: client.email, phone: client.phone, location: client.location, address: client.address, businessType: client.businessType ?? "", clientType: client.clientType, website: client.website ?? "", ownerUserId: client.ownerUserId, status: client.status, currentCatalogCode: null } : null,
        userName: upcomingUserMap.get(item.userId) ?? "Unknown user",
      };
    });

    const operationalIssues = operationalIssueCount({ overdueTasks, overdueFollowUps, blockedRequests: blocked });
    return Response.json({
      actor,
      generatedAt: new Date().toISOString(),
      businessTimeZone,
      stats: { activeUsers, superAdminUsers, adminUsers, salesUsers, clients, visitsMonth, plannedVisits, completedVisits, catalogsIssued: issued, blockedRequests: blocked, followUpsDue: followUps, overdueFollowUps, operationalIssues, profileCompletion, activeAttendance, overdueTasks, unreadNotifications, trackedEmployees, pendingLeave },
      trend: trendDays.map((day) => ({ day, ...(trendMap.get(day) ?? { count: 0, completed: 0, planned: 0 }) })),
      activities, attention, overdueTaskAttention, team, upcoming,
    });
  } catch (error) {
    return jsonError(error, "Could not load dashboard.");
  }
}
