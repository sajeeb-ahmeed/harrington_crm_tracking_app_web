import { withTransaction } from "@/db/mysql";
import { ActivityLog, CatalogAllocation, CatalogIssuance, CatalogRequest, Client, User } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { apiError, requiredText } from "@/lib/api";
import { clampPagination, paginationMeta, paginationRequest, sortDirection } from "@/lib/request";
import { escapeRegex } from "@/lib/normalize";
import { parseJsonBody } from "@/lib/validation";
import { CatalogPatchBody, CatalogReviewBody } from "@/lib/schemas";
import { randomBytes } from "node:crypto";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CATALOGS_VIEW);
    const url = new URL(request.url);
    const filter: Record<string, unknown> = {};
    if (actor.dataScope === "SELF") filter.requestedBy = actor.id;
    else if (actor.dataScope === "TEAM") filter.requestedBy = { $in: await scopedEmployeeIds(actor) };
    const status = url.searchParams.get("status")?.trim();
    if (status && status !== "ALL") filter.status = status;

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
          { reference: regex }, { catalogType: regex }, { purpose: regex },
          { clientId: { $in: matchingClientIds } }, { requestedBy: { $in: matchingUserIds } },
        ] },
      ];
    }
    const pagination = paginationRequest(url, 20, 100);
    const sortKeyMap: Record<string, string> = { reference: "reference", status: "status", catalogType: "catalogType", createdAt: "createdAt", resolvedAt: "resolvedAt" };
    const sortKey = sortKeyMap[url.searchParams.get("sortBy") || ""] || "createdAt";
    const total = await CatalogRequest.countDocuments(filter);
    const boundedPagination = clampPagination(pagination, total);
    const catalogQuery = CatalogRequest.find(filter).sort({ [sortKey]: sortDirection(url.searchParams.get("sortDir")), id: 1 }).skip(boundedPagination.skip).limit(boundedPagination.limit);
    const requests = await catalogQuery.lean();
    const clientIds = [...new Set(requests.map((record) => record.clientId))];
    const userIds = [...new Set(requests.map((record) => record.requestedBy))];
    const [clients, users, issuances] = await Promise.all([
      Client.find({ id: { $in: clientIds } }).lean(),
      User.find({ id: { $in: userIds } }).lean(),
      CatalogIssuance.find({ requestId: { $in: requests.map((record) => record.id) } }).sort({ issuedAt: -1 }).lean(),
    ]);
    const clientMap = new Map(clients.map((client) => [client.id, client]));
    const userMap = new Map(users.map((user) => [user.id, user]));
    const issuanceMap = new Map<string, typeof issuances[number]>();
    for (const issuance of issuances) if (!issuanceMap.has(issuance.requestId)) issuanceMap.set(issuance.requestId, issuance);

    return Response.json({
      catalogs: requests.map((record) => {
        const client = clientMap.get(record.clientId);
        const requester = userMap.get(record.requestedBy);
        const issuance = issuanceMap.get(record.id);
        return {
          id: record.id,
          reference: record.reference,
          catalogType: record.catalogType,
          purpose: record.purpose,
          status: record.status,
          duplicateReason: record.duplicateReason ?? null,
          resolutionNote: record.resolutionNote ?? null,
          createdAt: record.createdAt.toISOString(),
          resolvedAt: record.resolvedAt?.toISOString() ?? null,
          visitId: record.visitId ?? null,
          distributionSource: record.distributionSource ?? "LEGACY_APPLICATION",
          clientId: record.clientId,
          clientName: client?.businessName ?? "Unknown client",
          location: client?.location ?? "",
          requestedBy: requester?.name ?? "Unknown user",
          catalogCode: issuance?.catalogCode ?? null,
          receiverName: issuance?.receiverName ?? null,
          distributionNote: issuance?.distributionNote ?? null,
          isReplacement: issuance?.isReplacement ? 1 : 0,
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
    requirePermission(actor, PERMISSIONS.CATALOGS_MANAGE);
    const body = await parseJsonBody(request, CatalogReviewBody);
    const requestId = body.requestId;
    const action = body.action;
    const note = body.note;
    const record = await CatalogRequest.findOne({ id: requestId }).lean();
    if (!record) return Response.json({ error: "Catalog request not found." }, { status: 404 });
    const accessError = await canAccessCatalogRequest(actor, record.requestedBy);
    if (accessError) return accessError;
    if (!["BLOCKED", "HOLD"].includes(record.status)) {
      return Response.json({ error: "This catalog request has already been resolved." }, { status: 409 });
    }

    if (action === "CONFIRM_DUPLICATE" || action === "REJECT") {
      const status = action === "CONFIRM_DUPLICATE" ? "CONFIRMED_DUPLICATE" : "REJECTED";
      await withTransaction(async (session) => {
        const update = await CatalogRequest.updateOne(
          { id: requestId, status: { $in: ["BLOCKED", "HOLD"] } },
          { $set: { status, resolutionNote: note || "Reviewed by Admin", resolvedAt: new Date() } },
          { session },
        );
        if (update.modifiedCount !== 1) throw new Error("This catalog request was resolved by another Admin.");
        await ActivityLog.create([{
          id: crypto.randomUUID(), actorUserId: actor.id, action: "CATALOG_REVIEWED",
          entityType: "catalog_request", entityId: requestId, detail: `${record.reference} marked ${status}`,
        }], { session });
      });
      return Response.json({ ok: true, status });
    }

    if (action === "REPLACEMENT") {
      const issuanceId = crypto.randomUUID();
      const code = replacementCode();
      await withTransaction(async (session) => {
        const currentRequest = await CatalogRequest.findOne({ id: requestId }).session(session).lean();
        if (!currentRequest || !["BLOCKED", "HOLD"].includes(currentRequest.status)) {
          throw new Error("This catalog request was already resolved by another Admin.");
        }
        const allocation = await CatalogAllocation.findOne({ clientId: currentRequest.clientId }).session(session).lean();
        if (!allocation) throw new Error("No active catalog exists to replace for this client.");
        await CatalogIssuance.updateOne(
          { id: allocation.currentIssuanceId, status: "ACTIVE" },
          { $set: { status: "REPLACED" } },
          { session },
        );
        await CatalogIssuance.create([{
          id: issuanceId,
          clientId: currentRequest.clientId,
          requestId,
          catalogCode: code,
          issuedBy: actor.id,
          isReplacement: true,
          replacementReason: note || "Approved replacement",
          receiverName: null,
          distributionNote: note || "Approved replacement",
          visitId: currentRequest.visitId ?? null,
          status: "ACTIVE",
          issuedAt: new Date(),
        }], { session });
        await CatalogAllocation.updateOne(
          { clientId: currentRequest.clientId, currentIssuanceId: allocation.currentIssuanceId },
          { $set: { currentIssuanceId: issuanceId, catalogCode: code, sourceVisitId: currentRequest.visitId ?? allocation.sourceVisitId ?? null, updatedAt: new Date() } },
          { session },
        );
        await CatalogRequest.updateOne(
          { id: requestId },
          { $set: { status: "REPLACEMENT_ISSUED", resolutionNote: note || "Approved replacement", resolvedAt: new Date() } },
          { session },
        );
        await ActivityLog.create([{
          id: crypto.randomUUID(), actorUserId: actor.id, action: "CATALOG_REPLACED",
          entityType: "catalog_request", entityId: requestId, detail: `Replacement catalog ${code} issued`,
        }], { session });
      });
      return Response.json({ ok: true, status: "REPLACEMENT_ISSUED", catalogCode: code });
    }

    return Response.json({ error: "Unsupported catalog action." }, { status: 400 });
  } catch (error) {
    if (isDuplicateKey(error)) return Response.json({ error: "Another catalog allocation already exists for this client." }, { status: 409 });
    return apiError(error);
  }
}


export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CATALOGS_MANAGE);
    const body = await parseJsonBody(request, CatalogPatchBody);
    const id = body.id;
    const record = await CatalogRequest.findOne({ id }).lean();
    if (!record) return Response.json({ error: "Catalog request not found." }, { status: 404 });
    const accessError = await canAccessCatalogRequest(actor, record.requestedBy);
    if (accessError) return accessError;
    if (["ISSUED", "REPLACEMENT_ISSUED", "CONFIRMED_DUPLICATE"].includes(record.status)) {
      return Response.json({ error: "Resolved catalog history cannot be edited." }, { status: 409 });
    }
    const update: Record<string, unknown> = {};
    if (typeof body.catalogType === "string") update.catalogType = requiredText(body.catalogType, "Catalog type");
    if (typeof body.purpose === "string") update.purpose = requiredText(body.purpose, "Purpose");
    if (typeof body.resolutionNote === "string") update.resolutionNote = body.resolutionNote.trim().slice(0, 500) || null;
    if (!Object.keys(update).length) return Response.json({ error: "No valid changes were supplied." }, { status: 400 });

    await withTransaction(async (session) => {
      await CatalogRequest.updateOne({ id }, { $set: update }, { session, runValidators: true });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id, action: "CATALOG_REQUEST_UPDATED",
        entityType: "catalog_request", entityId: id, detail: `Updated catalog request ${record.reference}`,
      }], { session });
    });
    return Response.json({ ok: true, request: { ...record, ...update } });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CATALOGS_MANAGE);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const id = (typeof body.id === "string" ? body.id : new URL(request.url).searchParams.get("id"))?.trim();
    if (!id) return Response.json({ error: "Catalog request ID is required." }, { status: 400 });
    const record = await CatalogRequest.findOne({ id }).lean();
    if (!record) return Response.json({ error: "Catalog request not found." }, { status: 404 });
    const accessError = await canAccessCatalogRequest(actor, record.requestedBy);
    if (accessError) return accessError;
    if (["ISSUED", "REPLACEMENT_ISSUED"].includes(record.status)) {
      return Response.json({ error: "Issued catalog records cannot be deleted. Use the controlled replacement or revocation workflow." }, { status: 409 });
    }
    if (record.status === "CANCELLED") return Response.json({ ok: true, status: "CANCELLED" });
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "Cancelled from catalog control";
    await withTransaction(async (session) => {
      await CatalogRequest.updateOne({ id }, { $set: { status: "CANCELLED", resolutionNote: note, resolvedAt: new Date() } }, { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id, action: "CATALOG_REQUEST_CANCELLED",
        entityType: "catalog_request", entityId: id, detail: `Cancelled catalog request ${record.reference}`,
      }], { session });
    });
    return Response.json({ ok: true, status: "CANCELLED", archived: true });
  } catch (error) {
    return apiError(error);
  }
}

async function canAccessCatalogRequest(
  actor: Awaited<ReturnType<typeof getActor>>,
  requestedBy: string,
): Promise<Response | null> {
  if (actor.dataScope === "ORGANIZATION" || actor.id === requestedBy) return null;
  if (actor.dataScope === "TEAM") {
    const scopedIds = await scopedEmployeeIds(actor);
    return scopedIds.includes(requestedBy)
      ? null
      : Response.json({ error: "Catalog request is outside your assigned team." }, { status: 403 });
  }
  return Response.json({ error: "Catalog request is outside your authorized scope." }, { status: 403 });
}

function replacementCode(): string {
  return `REP-${new Date().getFullYear().toString().slice(-2)}-${Date.now().toString().slice(-6)}-${randomBytes(2).toString("hex").toUpperCase()}`;
}
function isDuplicateKey(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const databaseError = error as { code?: number | string; errno?: number };
  return databaseError.code === 11000 || databaseError.code === "ER_DUP_ENTRY" || databaseError.errno === 1062;
}
