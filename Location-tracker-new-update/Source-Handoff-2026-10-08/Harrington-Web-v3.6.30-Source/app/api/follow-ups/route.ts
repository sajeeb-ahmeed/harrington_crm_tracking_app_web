import { withTransaction } from "@/db/mysql";
import { ActivityLog, AttendanceSession, Client, User, Visit } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, normalizeRole, scopedEmployeeIds } from "@/lib/permissions";
import { apiError, requiredText } from "@/lib/api";
import { clampPagination, paginationMeta, paginationRequest, sortDirection } from "@/lib/request";
import { escapeRegex } from "@/lib/normalize";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";

import { businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.FOLLOWUPS_VIEW);
    const url = new URL(request.url);
    const filter: Record<string, unknown> = { nextAction: { $ne: null }, followUpDate: { $ne: null } };
    let permittedUserIds: string[] | null = null;
    if (actor.dataScope === "SELF") {
      permittedUserIds = [actor.id];
      filter.userId = actor.id;
    } else if (actor.dataScope === "TEAM") {
      permittedUserIds = await scopedEmployeeIds(actor);
      filter.userId = { $in: permittedUserIds };
    }

    const userId = url.searchParams.get("user")?.trim();
    if (userId && userId !== "ALL" && actor.dataScope !== "SELF") {
      if (permittedUserIds && !permittedUserIds.includes(userId)) {
        return Response.json({ error: "You cannot view follow-ups for this user." }, { status: 403 });
      }
      filter.userId = userId;
    }
    const requestedStatus = url.searchParams.get("status")?.trim();
    if (requestedStatus && requestedStatus !== "ALL") {
      if (requestedStatus === "OPEN") filter.$or = [{ followUpStatus: "OPEN" }, { followUpStatus: null }, { followUpStatus: { $exists: false } }];
      else filter.followUpStatus = requestedStatus;
    }
    const from = url.searchParams.get("from")?.trim();
    const to = url.searchParams.get("to")?.trim();
    if (from || to) {
      const followUpDate: Record<string, string> = { $ne: "" };
      if (from) followUpDate.$gte = from;
      if (to) followUpDate.$lte = to;
      filter.followUpDate = followUpDate;
    }

    const search = url.searchParams.get("search")?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      const [matchingClientIds, matchingUserIds] = await Promise.all([
        Client.find({ $or: [{ businessName: regex }, { contactName: regex }, { email: regex }, { phone: regex }] }).distinct("id"),
        User.find({ $or: [{ name: regex }, { employeeId: regex }, { email: regex }] }).distinct("id"),
      ]);
      filter.$and = [
        ...(Array.isArray(filter.$and) ? filter.$and as Record<string, unknown>[] : []),
        { $or: [
          { nextAction: regex }, { purpose: regex }, { notes: regex },
          { clientId: { $in: matchingClientIds } }, { userId: { $in: matchingUserIds } },
        ] },
      ];
    }
    const pagination = paginationRequest(url, 20, 100);
    const sortKeyMap: Record<string, string> = { dueDate: "followUpDate", visitDate: "visitDate", status: "followUpStatus", createdAt: "createdAt", updatedAt: "updatedAt" };
    const requestedSort = url.searchParams.get("sortBy") || "";
    const sortKey = sortKeyMap[requestedSort];
    const total = await Visit.countDocuments(filter);
    const boundedPagination = clampPagination(pagination, total);
    const followUpQuery = Visit.find(filter).sort(sortKey ? { [sortKey]: sortDirection(url.searchParams.get("sortDir")), id: 1 } : { followUpDate: 1, createdAt: -1, id: 1 }).skip(boundedPagination.skip).limit(boundedPagination.limit);
    const rows = await followUpQuery.lean();
    const clientIds = [...new Set(rows.map((row) => row.clientId))];
    const userIds = [...new Set(rows.map((row) => row.userId))];
    const [clients, users] = await Promise.all([
      Client.find({ id: { $in: clientIds } }).lean(),
      User.find({ id: { $in: userIds } }).lean(),
    ]);
    const clientMap = new Map(clients.map((client) => [client.id, client.businessName]));
    const userMap = new Map(users.map((user) => [user.id, user]));
    const today = businessDateInZone(new Date(), await configuredBusinessTimeZone());
    return Response.json({
      followUps: rows.map((row) => {
        const status = row.followUpStatus ?? (row.status === "FOLLOW_UP" ? "OPEN" : "COMPLETED");
        return {
          id: row.id,
          clientId: row.clientId,
          clientName: clientMap.get(row.clientId) ?? "Unknown client",
          userId: row.userId,
          userName: userMap.get(row.userId)?.name ?? "Unknown user",
          userRole: normalizeRole(userMap.get(row.userId)?.roleKey || userMap.get(row.userId)?.role || "SALES_USER"),
          action: row.nextAction,
          dueDate: row.followUpDate,
          status,
          overdue: status === "OPEN" && Boolean(row.followUpDate && row.followUpDate < today),
          purpose: row.purpose,
          outcome: row.outcome,
          notes: row.notes,
          location: row.location,
          products: row.products,
          visitDate: row.visitDate,
          completionNote: row.followUpCompletionNote ?? null,
          completedAt: row.followUpCompletedAt?.toISOString() ?? null,
        };
      }),
      pagination: paginationMeta(boundedPagination, total),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.FOLLOWUPS_CREATE);
    const body = (await request.json()) as Record<string, unknown>;
    const visitId = requiredText(body.visitId, "Visit ID");
    const action = requiredText(body.action, "Follow-up action").slice(0, 300);
    const dueDate = requiredText(body.dueDate, "Due date");
    const visit = await Visit.findOne({ id: visitId }).lean();
    if (!visit) return Response.json({ error: "Visit not found." }, { status: 404 });
    const accessError = await canManageFollowUp(actor, visit.userId);
    if (accessError) return accessError;

    await withTransaction(async (session) => {
      await Visit.updateOne({ id: visitId }, { $set: {
        nextAction: action,
        followUpDate: dueDate,
        followUpStatus: "OPEN",
        followUpCompletedAt: null,
        followUpCompletionNote: null,
        status: visit.status === "PLANNED" ? "PLANNED" : "FOLLOW_UP",
      } }, { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id, action: "FOLLOW_UP_CREATED",
        entityType: "visit", entityId: visitId, detail: `Created follow-up: ${action}`,
      }], { session });
    });
    if (body.location && typeof body.location === "object" && visit.userId === actor.id) {
      const [attendance, client] = await Promise.all([
        AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean(),
        Client.findOne({ id: visit.clientId }).lean(),
      ]);
      if (attendance) {
        await writeCheckpoint({
          employeeId: actor.id,
          source: "FOLLOWUP_LOGGED",
          visitId,
          attendanceSessionId: attendance.id,
          trackingSessionId: attendance.trackingSessionId,
          location: body.location as never,
          client,
          userAgent: request.headers.get("user-agent") || "",
        }).catch(() => undefined);
      }
    }
    return Response.json({ ok: true, id: visitId, status: "OPEN", action, dueDate }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.FOLLOWUPS_UPDATE);
    const body = (await request.json()) as Record<string, unknown>;
    const id = requiredText(body.id, "Follow-up ID");
    const visit = await Visit.findOne({ id }).lean();
    if (!visit) return Response.json({ error: "Follow-up not found." }, { status: 404 });
    const accessError = await canManageFollowUp(actor, visit.userId);
    if (accessError) return accessError;

    const action = typeof body.action === "string" ? body.action.trim().slice(0, 300) : visit.nextAction;
    const dueDate = typeof body.dueDate === "string" ? body.dueDate.trim() : visit.followUpDate;
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    let status = typeof body.status === "string" && ["OPEN", "COMPLETED", "CANCELLED"].includes(body.status)
      ? body.status as "OPEN" | "COMPLETED" | "CANCELLED"
      : visit.followUpStatus ?? "OPEN";
    if (!action || !dueDate) return Response.json({ error: "Follow-up action and due date are required." }, { status: 400 });
    if (status === "OPEN" && visit.status === "CANCELLED") status = "CANCELLED";

    await withTransaction(async (session) => {
      await Visit.updateOne({ id }, { $set: {
        nextAction: action,
        followUpDate: dueDate,
        followUpStatus: status,
        followUpCompletedAt: status === "COMPLETED" ? new Date() : null,
        followUpCompletionNote: status === "OPEN" ? null : note || null,
        status: visit.status === "PLANNED" ? "PLANNED" : status === "OPEN" ? "FOLLOW_UP" : visit.status,
      } }, { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id,
        action: status === "COMPLETED" ? "FOLLOW_UP_COMPLETED" : status === "CANCELLED" ? "FOLLOW_UP_CANCELLED" : "FOLLOW_UP_UPDATED",
        entityType: "visit", entityId: id,
        detail: `${status === "OPEN" ? "Updated" : status === "COMPLETED" ? "Completed" : "Cancelled"} follow-up: ${action}`,
      }], { session });
    });
    return Response.json({ ok: true, status, action, dueDate });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.FOLLOWUPS_CANCEL);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const id = (typeof body.id === "string" ? body.id : new URL(request.url).searchParams.get("id"))?.trim();
    if (!id) return Response.json({ error: "Follow-up ID is required." }, { status: 400 });
    const visit = await Visit.findOne({ id }).lean();
    if (!visit) return Response.json({ error: "Follow-up not found." }, { status: 404 });
    const accessError = await canManageFollowUp(actor, visit.userId);
    if (accessError) return accessError;
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "Removed from active follow-up queue";

    await withTransaction(async (session) => {
      await Visit.updateOne({ id }, { $set: {
        followUpStatus: "CANCELLED",
        followUpCompletedAt: null,
        followUpCompletionNote: note,
      } }, { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id, action: "FOLLOW_UP_ARCHIVED",
        entityType: "visit", entityId: id, detail: `Archived follow-up: ${visit.nextAction ?? "Follow-up"}`,
      }], { session });
    });
    return Response.json({ ok: true, archived: true, status: "CANCELLED" });
  } catch (error) {
    return apiError(error);
  }
}

async function canManageFollowUp(actor: Awaited<ReturnType<typeof getActor>>, ownerId: string): Promise<Response | null> {
  if (actor.dataScope === "ORGANIZATION" || actor.id === ownerId) return null;
  if (actor.dataScope === "TEAM") {
    const scopedIds = await scopedEmployeeIds(actor);
    return scopedIds.includes(ownerId) ? null : Response.json({ error: "Follow-up is outside your assigned team." }, { status: 403 });
  }
  return Response.json({ error: "You can update only your assigned follow-ups." }, { status: 403 });
}
