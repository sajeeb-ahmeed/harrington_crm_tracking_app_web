import { ActivityLog, CatalogAllocation, CatalogIssuance, CatalogRequest, Client, User, Visit } from "@/db/models";
import { AccessError, getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { apiError } from "@/lib/api";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CATALOGS_VIEW);
    const requestId = new URL(request.url).searchParams.get("requestId")?.trim();
    if (!requestId) return Response.json({ error: "Catalog request ID is required." }, { status: 400 });

    const catalog = await CatalogRequest.findOne({ id: requestId }).lean();
    if (!catalog) return Response.json({ error: "Catalog request not found." }, { status: 404 });
    const scope = await scopedEmployeeIds(actor);
    if (actor.dataScope !== "ORGANIZATION" && !scope.includes(catalog.requestedBy)) {
      throw new AccessError("You do not have permission to view this catalog request.", 403);
    }

    const [client, requester, allocation, issuances, visits, activity] = await Promise.all([
      Client.findOne({ id: catalog.clientId }).lean(),
      User.findOne({ id: catalog.requestedBy }).lean(),
      CatalogAllocation.findOne({ clientId: catalog.clientId }).lean(),
      CatalogIssuance.find({ requestId }).sort({ issuedAt: -1 }).lean(),
      Visit.find({ clientId: catalog.clientId }).sort({ visitDate: -1 }).limit(12).lean(),
      ActivityLog.find({ $or: [{ entityId: requestId }, { entityId: catalog.clientId }] }).sort({ createdAt: -1 }).limit(60).lean(),
    ]);
    const userIds = [...new Set([
      catalog.requestedBy,
      ...visits.map((item) => item.userId),
      ...issuances.map((item) => item.issuedBy),
      ...activity.map((item) => item.actorUserId),
    ])];
    const users = await User.find({ id: { $in: userIds } }).lean();
    const userMap = new Map(users.map((item) => [item.id, item.name]));

    return Response.json({
      request: {
        id: catalog.id,
        reference: catalog.reference,
        catalogType: catalog.catalogType,
        purpose: catalog.purpose,
        status: catalog.status,
        duplicateReason: catalog.duplicateReason ?? null,
        resolutionNote: catalog.resolutionNote ?? null,
        createdAt: catalog.createdAt.toISOString(),
        updatedAt: catalog.updatedAt.toISOString(),
        resolvedAt: catalog.resolvedAt?.toISOString() ?? null,
        visitId: catalog.visitId ?? null,
        distributionSource: catalog.distributionSource ?? "LEGACY_APPLICATION",
      },
      client: client ? {
        id: client.id,
        businessName: client.businessName,
        contactName: client.contactName,
        email: client.email,
        phone: client.phone,
        location: client.location,
        address: client.address,
        businessType: client.businessType ?? "",
        clientType: client.clientType,
        contactDesignation: client.contactDesignation ?? "",
        website: client.website ?? "",
        status: client.status,
      } : null,
      requester: requester ? {
        id: requester.id,
        name: requester.name,
        role: requester.role,
        employeeId: requester.employeeId,
        territory: requester.territory,
      } : null,
      allocation: allocation ? {
        catalogCode: allocation.catalogCode,
        currentIssuanceId: allocation.currentIssuanceId,
        allocatedAt: allocation.allocatedAt.toISOString(),
        updatedAt: allocation.updatedAt.toISOString(),
      } : null,
      issuances: issuances.map((item) => ({
        id: item.id,
        catalogCode: item.catalogCode,
        status: item.status,
        isReplacement: item.isReplacement,
        replacementReason: item.replacementReason ?? null,
        visitId: item.visitId ?? null,
        receiverName: item.receiverName ?? null,
        distributionNote: item.distributionNote ?? null,
        issuedBy: userMap.get(item.issuedBy) ?? "Unknown user",
        issuedAt: item.issuedAt.toISOString(),
      })),
      relatedVisits: visits.map((item) => ({
        id: item.id,
        visitDate: item.visitDate,
        title: item.title || item.purpose,
        purpose: item.purpose,
        outcome: item.outcome,
        status: item.status,
        visitedWithCatalog: item.visitedWithCatalog ?? false,
        catalogAction: item.catalogAction ?? (item.catalogCode ? "DISTRIBUTED" : item.visitedWithCatalog ? "PRESENTED" : "NONE"),
        catalogCode: item.catalogCode ?? null,
        userName: userMap.get(item.userId) ?? "Unknown user",
      })),
      activity: activity.map((item) => ({
        id: item.id,
        action: item.action,
        detail: item.detail,
        actorName: userMap.get(item.actorUserId) ?? "System",
        createdAt: item.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}
