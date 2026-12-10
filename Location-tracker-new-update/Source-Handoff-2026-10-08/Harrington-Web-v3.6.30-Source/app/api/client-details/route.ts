import { ActivityLog, CatalogAllocation, CatalogIssuance, CatalogRequest, Client, User, Visit } from "@/db/models";
import { AccessError, getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { apiError } from "@/lib/api";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CLIENTS_VIEW);
    const clientId = new URL(request.url).searchParams.get("clientId")?.trim();
    if (!clientId) return Response.json({ error: "Client ID is required." }, { status: 400 });

    const client = await Client.findOne({ id: clientId }).lean();
    if (!client) return Response.json({ error: "Client not found." }, { status: 404 });
    const scope = await scopedEmployeeIds(actor);
    if (actor.dataScope !== "ORGANIZATION" && !scope.includes(client.ownerUserId)) {
      throw new AccessError("You do not have permission to view this client detail.", 403);
    }

    const [owner, visits, catalogs, allocation, issuances] = await Promise.all([
      User.findOne({ id: client.ownerUserId }).lean(),
      Visit.find({ clientId }).sort({ visitDate: -1, createdAt: -1 }).lean(),
      CatalogRequest.find({ clientId }).sort({ createdAt: -1 }).lean(),
      CatalogAllocation.findOne({ clientId }).lean(),
      CatalogIssuance.find({ clientId }).sort({ issuedAt: -1 }).lean(),
    ]);
    const requestIds = catalogs.map((item) => item.id);
    const relatedEntityIds = [clientId, ...visits.map((item) => item.id), ...requestIds];
    const activity = await ActivityLog.find({ entityId: { $in: relatedEntityIds } })
      .sort({ createdAt: -1 })
      .limit(80)
      .lean();
    const userIds = [...new Set([
      client.ownerUserId,
      ...visits.map((item) => item.userId),
      ...catalogs.map((item) => item.requestedBy),
      ...activity.map((item) => item.actorUserId),
    ])];
    const users = await User.find({ id: { $in: userIds } }).lean();
    const userMap = new Map(users.map((user) => [user.id, user.name]));
    const issuanceMap = new Map(issuances.map((item) => [item.requestId, item]));

    return Response.json({
      client: {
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
        notes: client.notes ?? "",
        ownerUserId: client.ownerUserId,
        ownerName: owner?.name ?? "Unknown",
        status: client.status,
        createdAt: client.createdAt.toISOString(),
        updatedAt: client.updatedAt.toISOString(),
      },
      stats: {
        visits: visits.length,
        completedVisits: visits.filter((item) => item.status === "COMPLETED").length,
        openFollowUps: visits.filter((item) => item.followUpStatus === "OPEN" || (item.status === "FOLLOW_UP" && !item.followUpStatus)).length,
        catalogRequests: catalogs.length,
        activeCatalog: allocation?.catalogCode ?? null,
      },
      visits: visits.map((visit) => ({
        id: visit.id,
        visitDate: visit.visitDate,
        title: visit.title || visit.purpose,
        purpose: visit.purpose,
        outcome: visit.outcome,
        products: visit.products,
        notes: visit.notes,
        visitedWithCatalog: visit.visitedWithCatalog ?? false,
        catalogAction: visit.catalogAction ?? (visit.catalogCode ? "DISTRIBUTED" : visit.visitedWithCatalog ? "PRESENTED" : "NONE"),
        catalogType: visit.catalogType ?? null,
        catalogCode: visit.catalogCode ?? null,
        catalogReceiver: visit.catalogReceiver ?? null,
        catalogDistributionNote: visit.catalogDistributionNote ?? null,
        catalogDistributedAt: visit.catalogDistributedAt?.toISOString() ?? null,
        clientCurrentCatalogCode: allocation?.catalogCode ?? null,
        client: {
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
          currentCatalogCode: allocation?.catalogCode ?? null,
        },
        nextAction: visit.nextAction ?? null,
        followUpDate: visit.followUpDate ?? null,
        followUpStatus: visit.followUpStatus ?? (visit.status === "FOLLOW_UP" ? "OPEN" : null),
        followUpCompletedAt: visit.followUpCompletedAt?.toISOString() ?? null,
        followUpCompletionNote: visit.followUpCompletionNote ?? null,
        status: visit.status,
        progress: visit.status === "COMPLETED" ? 100 : visit.status === "FOLLOW_UP" ? 65 : visit.status === "PLANNED" ? 25 : 0,
        location: visit.location,
        createdAt: visit.createdAt.toISOString(),
        updatedAt: visit.updatedAt.toISOString(),
        clientId: client.id,
        clientName: client.businessName,
        userId: visit.userId,
        userName: userMap.get(visit.userId) ?? "Unknown user",
      })),
      catalogs: catalogs.map((catalog) => {
        const issuance = issuanceMap.get(catalog.id);
        return {
          id: catalog.id,
          reference: catalog.reference,
          catalogType: catalog.catalogType,
          purpose: catalog.purpose,
          status: catalog.status,
          duplicateReason: catalog.duplicateReason ?? null,
          resolutionNote: catalog.resolutionNote ?? null,
          createdAt: catalog.createdAt.toISOString(),
          resolvedAt: catalog.resolvedAt?.toISOString() ?? null,
          requestedBy: userMap.get(catalog.requestedBy) ?? "Unknown user",
          visitId: catalog.visitId ?? null,
          distributionSource: catalog.distributionSource ?? "LEGACY_APPLICATION",
          catalogCode: issuance?.catalogCode ?? null,
          issuanceStatus: issuance?.status ?? null,
          issuedAt: issuance?.issuedAt?.toISOString() ?? null,
          isReplacement: issuance?.isReplacement ?? false,
        };
      }),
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
