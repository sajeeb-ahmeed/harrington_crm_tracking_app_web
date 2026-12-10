import { ActivityLog, AttendanceSession, CatalogAllocation, CatalogRequest, Client, Conversation, ConversationMember, LeaveRequest, Task, User, Visit } from "@/db/models";
import { AccessError, getActor, hasPermission, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { apiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { locationRows as loadLocationRows } from "@/lib/domain/location-store";
import { businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    const userId = new URL(request.url).searchParams.get("userId")?.trim();
    if (!userId) return Response.json({ error: "User ID is required." }, { status: 400 });

    requirePermission(actor, PERMISSIONS.USERS_VIEW);
    const target = await User.findOne({ id: userId }).lean();
    if (!target) return Response.json({ error: "User not found." }, { status: 404 });
    const scope = await scopedEmployeeIds(actor);
    if (actor.id !== target.id && !scope.includes(target.id)) throw new AccessError("You do not have permission to view this employee activity.", 403);

    const canViewAttendance = hasPermission(actor, PERMISSIONS.ATTENDANCE_VIEW);
    const canViewLocation = hasPermission(actor, PERMISSIONS.LOCATION_VIEW) || hasPermission(actor, PERMISSIONS.LOCATION_HISTORY);
    const canViewTasks = hasPermission(actor, PERMISSIONS.TASKS_VIEW);
    const canViewLeave = actor.id === target.id || hasPermission(actor, PERMISSIONS.HR_VIEW);
    const canViewConversations = actor.id === target.id || (actor.role === "SUPER_ADMIN" && hasPermission(actor, PERMISSIONS.CHAT_VIEW));

    const [clientRows, visitRows, catalogRows, activityRows, attendanceRows, locationRows, taskRows, leaveRows, membershipRows] = await Promise.all([
      Client.find({ ownerUserId: target.id }).sort({ createdAt: -1 }).lean(),
      Visit.find({ userId: target.id }).sort({ visitDate: -1, createdAt: -1 }).lean(),
      CatalogRequest.find({ requestedBy: target.id }).sort({ createdAt: -1 }).lean(),
      ActivityLog.find({ actorUserId: target.id }).sort({ createdAt: -1 }).limit(100).lean(),
      canViewAttendance ? AttendanceSession.find({ employeeId: target.id }).sort({ checkInTime: -1 }).limit(60).lean() : [],
      canViewLocation ? loadLocationRows({ employeeId: target.id }, { order: "desc", limit: 200 }) : [],
      canViewTasks ? Task.find({ $or: [{ assignedTo: target.id }, { assignedBy: target.id }] }).sort({ createdAt: -1 }).limit(100).lean() : [],
      canViewLeave ? LeaveRequest.find({ userId: target.id }).sort({ createdAt: -1 }).limit(50).lean() : [],
      canViewConversations ? ConversationMember.find({ userId: target.id }).sort({ joinedAt: -1 }).lean() : [],
    ]);
    const conversations = membershipRows.length ? await Conversation.find({ id: { $in: membershipRows.map((item) => item.conversationId) } }).select("id type name lastMessageAt isActive").lean() : [];
    if (actor.id !== target.id && canViewLocation) {
      await audit({ actorUserId: actor.id, action: "LOCATION_EMPLOYEE_DETAIL_VIEW", entityType: "USER", entityId: target.id, detail: `Viewed authorized location history summary for ${target.name}.` });
    }
    if (actor.id !== target.id && conversations.length) {
      await audit({ actorUserId: actor.id, action: "CHAT_CONVERSATION_OVERSIGHT_VIEW", entityType: "USER", entityId: target.id, detail: `Viewed authorized conversation membership summary for ${target.name}.` });
    }

    const clientIds = [...new Set([
      ...visitRows.map((row) => row.clientId),
      ...catalogRows.map((row) => row.clientId),
      ...clientRows.map((row) => row.id),
    ])];
    const [allClients, allocations] = await Promise.all([
      clientIds.length ? Client.find({ id: { $in: clientIds } }).lean() : [],
      clientIds.length ? CatalogAllocation.find({ clientId: { $in: clientIds } }).lean() : [],
    ]);
    const clientMap = new Map(allClients.map((client) => [client.id, client]));
    const allocationMap = new Map(allocations.map((allocation) => [allocation.clientId, allocation.catalogCode]));
    const today = businessDateInZone(new Date(), await configuredBusinessTimeZone());

    const visits = visitRows.map((visit) => {
      const client = clientMap.get(visit.clientId);
      const catalogAction = visit.catalogAction ?? (visit.catalogCode ? "DISTRIBUTED" : visit.visitedWithCatalog ? "PRESENTED" : "NONE");
      return ({
      id: visit.id,
      visitDate: visit.visitDate,
      title: visit.title || visit.purpose,
      purpose: visit.purpose,
      outcome: visit.outcome,
      products: visit.products,
      notes: visit.notes,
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
      followUpStatus: visit.followUpStatus ?? (visit.status === "FOLLOW_UP" ? "OPEN" : null),
      followUpCompletedAt: visit.followUpCompletedAt?.toISOString() ?? null,
      followUpCompletionNote: visit.followUpCompletionNote ?? null,
      status: visit.status,
      progress: visit.status === "COMPLETED" ? 100 : visit.status === "FOLLOW_UP" ? 65 : visit.status === "PLANNED" ? 25 : 0,
      location: visit.location,
      clientId: visit.clientId,
      clientName: client?.businessName ?? "Unknown client",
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
      userId: target.id,
      userName: target.name,
      createdAt: visit.createdAt.toISOString(),
      updatedAt: visit.updatedAt.toISOString(),
    });
    });

    const followUps = visits
      .filter((visit) => visit.nextAction && visit.followUpDate)
      .map((visit) => ({
        id: visit.id,
        clientId: visit.clientId,
        clientName: visit.clientName,
        userId: target.id,
        userName: target.name,
        userRole: target.role,
        action: visit.nextAction,
        dueDate: visit.followUpDate,
        status: visit.followUpStatus ?? "OPEN",
        overdue: (visit.followUpStatus ?? "OPEN") === "OPEN" && Boolean(visit.followUpDate && visit.followUpDate < today),
        purpose: visit.purpose,
        outcome: visit.outcome,
        notes: visit.notes,
        location: visit.location,
        products: visit.products,
        visitDate: visit.visitDate,
        completionNote: visit.followUpCompletionNote,
        completedAt: visit.followUpCompletedAt,
      }));

    return Response.json({
      user: {
        id: target.id,
        employeeId: target.employeeId,
        name: target.name,
        email: target.email,
        phone: target.phone,
        location: target.location,
        territory: target.territory,
        manager: target.manager ?? null,
        designation: target.designation ?? "",
        department: target.department ?? "",
        about: target.about ?? "",
        bio: target.bio ?? "",
        role: target.role,
        roleKey: target.roleKey ?? target.role,
        managerUserId: target.managerUserId ?? null,
        departmentId: target.departmentId ?? null,
        permissionAllow: target.permissionAllow ?? [],
        permissionDeny: target.permissionDeny ?? [],
        status: target.status,
        photoKey: target.photoKey ?? null,
        lastActiveAt: target.lastActiveAt?.toISOString() ?? null,
        createdAt: target.createdAt.toISOString(),
      },
      stats: {
        clients: clientRows.length,
        visits: visits.length,
        completedVisits: visits.filter((visit) => visit.status === "COMPLETED").length,
        plannedVisits: visits.filter((visit) => visit.status === "PLANNED").length,
        openFollowUps: followUps.filter((item) => item.status === "OPEN").length,
        overdueFollowUps: followUps.filter((item) => item.overdue).length,
        catalogs: catalogRows.filter((row) => ["ISSUED", "REPLACEMENT_ISSUED"].includes(row.status)).length,
        attendanceSessions: attendanceRows.length,
        locationPoints: locationRows.length,
        openTasks: taskRows.filter((row) => !["DONE", "CANCELLED"].includes(row.status)).length,
        pendingLeave: leaveRows.filter((row) => row.status === "PENDING").length,
        conversations: conversations.length,
      },
      clients: clientRows.map((client) => ({
        id: client.id,
        businessName: client.businessName,
        contactName: client.contactName,
        contactDesignation: client.contactDesignation ?? "",
        phone: client.phone,
        email: client.email,
        location: client.location,
        address: client.address,
        businessType: client.businessType ?? "",
        clientType: client.clientType,
        website: client.website ?? "",
        notes: client.notes ?? "",
        status: client.status,
        catalogCode: allocationMap.get(client.id) ?? null,
        createdAt: client.createdAt.toISOString(),
      })),
      visits,
      followUps,
      catalogs: catalogRows.map((catalog) => ({
        id: catalog.id,
        reference: catalog.reference,
        clientName: clientMap.get(catalog.clientId)?.businessName ?? "Unknown client",
        catalogType: catalog.catalogType,
        purpose: catalog.purpose,
        status: catalog.status,
        createdAt: catalog.createdAt.toISOString(),
        resolutionNote: catalog.resolutionNote ?? null,
        visitId: catalog.visitId ?? null,
        distributionSource: catalog.distributionSource ?? "LEGACY_APPLICATION",
        catalogCode: allocationMap.get(catalog.clientId) ?? null,
      })),
      attendance: attendanceRows.map((row) => ({ ...row, checkInTime: row.checkInTime.toISOString(), checkOutTime: row.checkOutTime?.toISOString() ?? null })),
      locations: locationRows.map((row) => ({ ...row, capturedAt: row.capturedAt.toISOString(), createdAt: row.createdAt.toISOString() })),
      tasks: taskRows.map((row) => ({ ...row, dueDate: row.dueDate?.toISOString() ?? null, completedAt: row.completedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() })),
      leaveRequests: leaveRows.map((row) => ({ ...row, reviewedAt: row.reviewedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() })),
      conversations: conversations.map((row) => ({ ...row, lastMessageAt: row.lastMessageAt?.toISOString() ?? null, joinedAt: membershipRows.find((item) => item.conversationId === row.id)?.joinedAt.toISOString() ?? null })),
      activity: activityRows.map((activity) => ({
        id: activity.id,
        action: activity.action,
        detail: activity.detail,
        createdAt: activity.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}
