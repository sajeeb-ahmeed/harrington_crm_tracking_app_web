import { randomUUID } from "node:crypto";
import { Notification, User } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { emitRealtime } from "@/lib/realtime";
import { sendPushToUsers } from "@/lib/push";
import { boundedPage, jsonError, parsePositiveInt } from "@/lib/request";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.NOTIFICATIONS_VIEW);
    const url = new URL(request.url);
    if (url.searchParams.get("mode") === "audience-preview") {
      requirePermission(actor, PERMISSIONS.NOTIFICATIONS_MANAGE);
      const audienceRole = String(
        url.searchParams.get("audienceRole") || "ALL_AUTHORIZED",
      ).toUpperCase();
      const scopedIds = await scopedEmployeeIds(actor);
      const recipients = await User.countDocuments({
        id: { $in: scopedIds },
        status: "ACTIVE",
        ...(audienceRole !== "ALL_AUTHORIZED"
          ? { $or: [{ role: audienceRole }, { roleKey: audienceRole }] }
          : {}),
      });
      return Response.json({ recipients, audienceRole });
    }
    const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
    const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 100);
    const unreadOnly = url.searchParams.get("unread") === "true";
    const filter = { userId: actor.id, ...(unreadOnly ? { readAt: null } : {}) };
    const total = await Notification.countDocuments(filter);
    const safePage = boundedPage(page, total, limit);
    const [notifications, unread] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip((safePage - 1) * limit).limit(limit).lean(),
      Notification.countDocuments({ userId: actor.id, readAt: null }),
    ]);
    return Response.json({ notifications, unread, pagination: { page: safePage, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return jsonError(error, "Could not load notifications.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.NOTIFICATIONS_MANAGE);
    const body = await request.json() as Record<string, unknown>;
    const title = required(body.title, "Title", 180);
    const message = required(body.message, "Message", 1000);
    const priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" = ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(String(body.priority))
      ? String(body.priority) as "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"
      : "MEDIUM";
    const audienceRole = String(body.audienceRole || "ALL_AUTHORIZED").toUpperCase();
    const scopedIds = await scopedEmployeeIds(actor);
    const users = await User.find({
      id: { $in: scopedIds },
      status: "ACTIVE",
      ...(audienceRole !== "ALL_AUTHORIZED" ? { $or: [{ role: audienceRole }, { roleKey: audienceRole }] } : {}),
    }).select("id").lean();
    const recipientIds = [...new Set(users.map((user) => user.id))];
    if (!recipientIds.length) return Response.json({ error: "No authorized recipients match this audience." }, { status: 400 });
    const createdAt = new Date();
    const rows = recipientIds.map((userId) => ({
      id: randomUUID(), userId, type: "OPERATIONAL_NOTICE", title, message,
      priority, actionUrl: body.actionUrl ? String(body.actionUrl).slice(0, 500) : null,
      entityType: "NOTICE", entityId: null, readAt: null, createdAt,
    }));
    await Notification.insertMany(rows, { ordered: false });
    for (const row of rows) emitRealtime("notification:new", row, [`user:${row.userId}`]);
    void sendPushToUsers(recipientIds, { title, body: message, data: { type: "OPERATIONAL_NOTICE", actionUrl: rows[0].actionUrl }, priority: priority === "CRITICAL" || priority === "HIGH" ? "high" : "default" }).catch(() => ({ attempted: 0 }));
    await audit({ actorUserId: actor.id, action: "NOTIFICATION_BROADCAST_CREATED", entityType: "NOTIFICATION", entityId: rows[0].id, detail: `Sent “${title}” to ${rows.length} authorized employee(s).` });
    return Response.json({ ok: true, recipients: rows.length }, { status: 201 });
  } catch (error) {
    return jsonError(error, "Could not create notification.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.NOTIFICATIONS_VIEW);
    const body = await request.json() as { id?: string; all?: boolean; read?: boolean };
    const readAt = body.read === false ? null : new Date();
    if (body.all) await Notification.updateMany({ userId: actor.id }, { $set: { readAt } });
    else if (body.id) await Notification.updateOne({ id: body.id, userId: actor.id }, { $set: { readAt } });
    else return Response.json({ error: "Notification ID or all=true is required." }, { status: 400 });
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error, "Could not update notifications.");
  }
}

function required(value: unknown, label: string, maximum: number): string {
  const result = String(value || "").trim();
  if (!result) throw new Error(`${label} is required.`);
  return result.slice(0, maximum);
}
