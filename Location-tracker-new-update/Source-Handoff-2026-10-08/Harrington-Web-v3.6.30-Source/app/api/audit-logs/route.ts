import { ActivityLog, User } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS } from "@/lib/permissions";
import { boundedPage, jsonError, parsePositiveInt } from "@/lib/request";
import { escapeRegex } from "@/lib/normalize";
import { businessBoundary, configuredBusinessTimeZone } from "@/lib/domain/business-time";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.AUDIT_LOGS_VIEW);
    const url = new URL(request.url);
    const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
    const limit = parsePositiveInt(url.searchParams.get("limit"), 30, 100);
    const filter: Record<string, unknown> = {};
    const action = url.searchParams.get("action");
    const actorUserId = url.searchParams.get("actorUserId");
    const entityType = url.searchParams.get("entityType");
    const search = url.searchParams.get("search")?.trim();
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (action && action !== "ALL") filter.action = action;
    if (actorUserId && actorUserId !== "ALL") filter.actorUserId = actorUserId;
    if (entityType && entityType !== "ALL") filter.entityType = entityType;
    if (search) filter.detail = { $regex: escapeRegex(search), $options: "i" };
    if (from || to) {
      const timeZone = await configuredBusinessTimeZone();
      filter.createdAt = { ...(from ? { $gte: businessBoundary(from, false, timeZone) } : {}), ...(to ? { $lte: businessBoundary(to, true, timeZone) } : {}) };
    }
    const total = await ActivityLog.countDocuments(filter);
    const safePage = boundedPage(page, total, limit);
    const [logs, actors, actions, entityTypes] = await Promise.all([
      ActivityLog.find(filter).sort({ createdAt: -1 }).skip((safePage - 1) * limit).limit(limit).lean(),
      User.find({}).select("id name employeeId role roleKey photoKey").sort({ name: 1 }).lean(),
      ActivityLog.distinct("action"),
      ActivityLog.distinct("entityType"),
    ]);
    const actorMap = new Map(actors.map((item) => [item.id, item]));
    return Response.json({ logs: logs.map((log) => ({ ...log, actor: actorMap.get(log.actorUserId) || null })), actors, actions: actions.sort(), entityTypes: entityTypes.sort(), pagination: { page: safePage, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return jsonError(error, "Could not load audit logs.");
  }
}
