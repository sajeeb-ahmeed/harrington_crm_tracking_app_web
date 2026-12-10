import { randomUUID } from "node:crypto";
import { AttendanceSession, Client, Task, User, Visit } from "@/db/models";
import { getActor, hasPermission, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { notifyUsers } from "@/lib/notify";
import { emitRealtime } from "@/lib/realtime";
import { boundedPage, jsonError, parsePositiveInt } from "@/lib/request";
import { escapeRegex } from "@/lib/normalize";
import { parseJsonBody } from "@/lib/validation";
import { TaskCreateBody } from "@/lib/schemas";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";
import { businessBoundary, businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.TASKS_VIEW);
    const url = new URL(request.url);
    const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
    const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 100);
    const scopedIds = await scopedEmployeeIds(actor);
    const filter: Record<string, unknown> = { $or: [{ assignedTo: { $in: scopedIds } }, { assignedBy: { $in: scopedIds } }] };
    const status = url.searchParams.get("status");
    const priority = url.searchParams.get("priority");
    const assignee = url.searchParams.get("assignee");
    const search = url.searchParams.get("search")?.trim();
    if (status && status !== "ALL") filter.status = status;
    if (priority && priority !== "ALL") filter.priority = priority;
    if (assignee && assignee !== "ALL") {
      if (!scopedIds.includes(assignee)) return Response.json({ error: "Assignee is outside your authorized scope." }, { status: 403 });
      filter.assignedTo = assignee;
    }
    if (search) filter.$and = [{ $or: [{ title: { $regex: escapeRegex(search), $options: "i" } }, { description: { $regex: escapeRegex(search), $options: "i" } }] }];
    const total = await Task.countDocuments(filter);
    const safePage = boundedPage(page, total, limit);
    const rows = await Task.find(filter).sort({ status: 1, priority: -1, dueDate: 1, createdAt: -1 }).skip((safePage - 1) * limit).limit(limit).lean();
    const userIds = [...new Set(rows.flatMap((row) => [row.assignedBy, ...row.assignedTo]))];
    const clientIds = [...new Set(rows.map((row) => row.clientId).filter(Boolean) as string[])];
    const visitIds = [...new Set(rows.map((row) => row.visitId).filter(Boolean) as string[])];
    const [users, clients, visits, eligiblePeople] = await Promise.all([
      User.find({ id: { $in: userIds } }).select("id name employeeId role photoKey designation department").lean(),
      Client.find({ id: { $in: clientIds } }).select("id businessName contactName location").lean(),
      Visit.find({ id: { $in: visitIds } }).select("id title visitDate clientId").lean(),
      User.find({ id: { $in: scopedIds }, status: "ACTIVE" }).select("id name employeeId role roleKey photoKey designation department").sort({ name: 1 }).lean(),
    ]);
    const userMap = new Map(users.map((item) => [item.id, item]));
    const clientMap = new Map(clients.map((item) => [item.id, item]));
    const visitMap = new Map(visits.map((item) => [item.id, item]));
    return Response.json({
      tasks: rows.map((row) => ({
        ...row,
        assignees: row.assignedTo.map((id) => userMap.get(id)).filter(Boolean),
        assigner: userMap.get(row.assignedBy) || null,
        client: row.clientId ? clientMap.get(row.clientId) || null : null,
        visit: row.visitId ? visitMap.get(row.visitId) || null : null,
        overdue: Boolean(row.dueDate && row.dueDate < new Date() && !["DONE", "CANCELLED"].includes(row.status)),
      })),
      people: eligiblePeople,
      pagination: { page: safePage, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return jsonError(error, "Could not load tasks.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.TASKS_CREATE);
    const body = await parseJsonBody(request, TaskCreateBody);
    const title = body.title;
    const description = body.description;
    const assignedTo = Array.isArray(body.assignedTo) ? [...new Set(body.assignedTo)] : [actor.id];
    if (!assignedTo.length) return Response.json({ error: "Choose at least one task assignee." }, { status: 400 });
    if (assignedTo.length > 100) return Response.json({ error: "A task can have at most 100 assignees." }, { status: 400 });
    const assigningOthers = assignedTo.some((id) => id !== actor.id);
    if (assigningOthers) requirePermission(actor, PERMISSIONS.TASKS_ASSIGN);
    const scopedIds = await scopedEmployeeIds(actor);
    if (assignedTo.some((id) => !scopedIds.includes(id))) {
      return Response.json({ error: "One or more assignees are outside your authorized team." }, { status: 403 });
    }
    const validAssigneeCount = await User.countDocuments({ id: { $in: assignedTo }, status: "ACTIVE" });
    if (validAssigneeCount !== assignedTo.length) return Response.json({ error: "One or more assignees are unavailable." }, { status: 400 });
    const clientId = body.clientId || null;
    const visitId = body.visitId || null;
    const [client, visit] = await Promise.all([
      clientId ? Client.findOne({ id: clientId, status: "ACTIVE" }).select("id ownerUserId").lean() : null,
      visitId ? Visit.findOne({ id: visitId, status: { $ne: "CANCELLED" } }).select("id clientId userId").lean() : null,
    ]);
    if (clientId && !client) return Response.json({ error: "Linked client was not found or is inactive." }, { status: 404 });
    if (visitId && !visit) return Response.json({ error: "Linked visit was not found or is cancelled." }, { status: 404 });
    if (client && actor.dataScope !== "ORGANIZATION" && !scopedIds.includes(client.ownerUserId)) return Response.json({ error: "Linked client is outside your authorized scope." }, { status: 403 });
    if (visit && actor.dataScope !== "ORGANIZATION" && !scopedIds.includes(visit.userId)) return Response.json({ error: "Linked visit is outside your authorized scope." }, { status: 403 });
    if (clientId && visit && visit.clientId !== clientId) return Response.json({ error: "Linked visit does not belong to the selected client." }, { status: 400 });
    const id = randomUUID();
    const timeZone = await configuredBusinessTimeZone();
    const dueDate = body.dueDate ? (String(body.dueDate).length === 10 ? businessBoundary(String(body.dueDate), true, timeZone) : new Date(String(body.dueDate))) : null;
    if (dueDate && Number.isNaN(dueDate.getTime())) return Response.json({ error: "Due date is invalid." }, { status: 400 });
    if (dueDate && dueDate.getTime() < startOfToday(timeZone).getTime()) {
      return Response.json({ error: "Due date cannot be in the past. Use a current or future date." }, { status: 400 });
    }
    const priority = body.priority;
    const task = await Task.create({
      id,
      title,
      description,
      status: "TODO",
      priority,
      assignedTo,
      assignedBy: actor.id,
      dueDate,
      clientId: clientId || visit?.clientId || null,
      visitId,
      progress: 0,
      completionNote: null,
      completedAt: null,
    });
    await audit({ actorUserId: actor.id, action: "TASK_CREATED", entityType: "TASK", entityId: id, detail: `Created task “${title}” for ${assignedTo.length} assignee(s).` });
    await notifyUsers(assignedTo.filter((idValue) => idValue !== actor.id), { type: "TASK_ASSIGNED", title: "New task assigned", message: title, entityType: "TASK", entityId: id });
    emitRealtime("task:update", { action: "CREATED", task: task.toObject() }, assignedTo.map((idValue) => `user:${idValue}`));
    return Response.json({ task: task.toObject() }, { status: 201 });
  } catch (error) {
    return jsonError(error, "Could not create task.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.TASKS_UPDATE);
    const body = await request.json() as Record<string, unknown>;
    const timeZone = await configuredBusinessTimeZone();
    const id = required(body.id, "Task ID", 100);
    const task = await Task.findOne({ id });
    if (!task) return Response.json({ error: "Task not found." }, { status: 404 });
    const scopedIds = await scopedEmployeeIds(actor);
    const assigned = task.assignedTo.includes(actor.id);
    const managesTask = actor.dataScope === "ORGANIZATION" || task.assignedBy === actor.id || task.assignedTo.some((userId) => scopedIds.includes(userId));
    if (!assigned && !managesTask) return Response.json({ error: "Task is outside your authorized scope." }, { status: 403 });
    if (typeof body.status === "string" && ["TODO", "IN_PROGRESS", "BLOCKED", "DONE", "CANCELLED"].includes(body.status)) task.status = body.status as typeof task.status;
    if (body.progress !== undefined) task.progress = Math.max(0, Math.min(100, Number(body.progress) || 0));
    if (typeof body.completionNote === "string") task.completionNote = body.completionNote.trim().slice(0, 1500) || null;
    if (managesTask && hasPermission(actor, PERMISSIONS.TASKS_ASSIGN)) {
      if (typeof body.title === "string") task.title = required(body.title, "Task title", 200);
      if (typeof body.description === "string") task.description = optional(body.description, 4000);
      if (typeof body.priority === "string" && ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(body.priority)) task.priority = body.priority as typeof task.priority;
      if (body.dueDate === null || body.dueDate === "") task.dueDate = null;
      else if (typeof body.dueDate === "string") {
        const due = new Date(body.dueDate);
        if (Number.isNaN(due.getTime())) return Response.json({ error: "Due date is invalid." }, { status: 400 });
        if (due.getTime() < startOfToday(timeZone).getTime()) return Response.json({ error: "Due date cannot be in the past." }, { status: 400 });
        task.dueDate = due;
      }
    }
    const newlyCompleted = task.status === "DONE" && !task.completedAt;
    if (task.status === "DONE") {
      task.progress = 100;
      task.completedAt ||= new Date();
    } else task.completedAt = null;
    await task.save();
    if (newlyCompleted && body.location && typeof body.location === "object") {
      const [attendance, client] = await Promise.all([
        AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean(),
        task.clientId ? Client.findOne({ id: task.clientId }).lean() : null,
      ]);
      if (attendance) {
        await writeCheckpoint({
          employeeId: actor.id,
          source: "TASK_COMPLETED",
          visitId: task.visitId,
          attendanceSessionId: attendance.id,
          trackingSessionId: attendance.trackingSessionId,
          location: body.location as never,
          client,
          userAgent: request.headers.get("user-agent") || "",
        }).catch(() => undefined);
      }
    }
    await audit({ actorUserId: actor.id, action: "TASK_UPDATED", entityType: "TASK", entityId: id, detail: `Updated task status to ${task.status} with ${task.progress}% progress.` });
    emitRealtime("task:update", { action: "UPDATED", task: task.toObject() }, task.assignedTo.map((idValue) => `user:${idValue}`));
    return Response.json({ task: task.toObject() });
  } catch (error) {
    return jsonError(error, "Could not update task.");
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.TASKS_UPDATE);
    const url = new URL(request.url);
    const id = url.searchParams.get("id") || "";
    const task = await Task.findOne({ id });
    if (!task) return Response.json({ error: "Task not found." }, { status: 404 });
    if (task.assignedBy !== actor.id && actor.dataScope !== "ORGANIZATION") return Response.json({ error: "Only the assigner or an authorized administrator can cancel this task." }, { status: 403 });
    if (task.status === "CANCELLED") return Response.json({ ok: true, alreadyCancelled: true, status: "CANCELLED" });
    task.status = "CANCELLED";
    await task.save();
    await audit({ actorUserId: actor.id, action: "TASK_CANCELLED", entityType: "TASK", entityId: id, detail: `Cancelled task “${task.title}”.` });
    emitRealtime("task:update", { action: "CANCELLED", task: task.toObject() }, task.assignedTo.map((idValue) => `user:${idValue}`));
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error, "Could not cancel task.");
  }
}

function required(value: unknown, label: string, maximum: number): string {
  const result = String(value || "").trim();
  if (!result) throw new Error(`${label} is required.`);
  return result.slice(0, maximum);
}
function optional(value: unknown, maximum: number): string { return String(value || "").trim().slice(0, maximum); }

function startOfToday(timeZone: string): Date {
  return businessBoundary(businessDateInZone(new Date(), timeZone), false, timeZone);
}
