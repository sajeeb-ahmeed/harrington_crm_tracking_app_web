export type VisitSerializationRecord = {
  id: string;
  clientId: string;
  userId: string;
  visitDate: string;
  title: string;
  purpose: string;
  outcome: string;
  products: string;
  notes: string;
  visitedWithCatalog: boolean;
  catalogAction: "NONE" | "PRESENTED" | "DISTRIBUTED";
  catalogType: string | null;
  catalogCode: string | null;
  catalogReceiver: string | null;
  catalogDistributionNote: string | null;
  catalogDistributedAt: Date | null;
  nextAction: string | null;
  followUpDate: string | null;
  followUpStatus: "OPEN" | "COMPLETED" | "CANCELLED" | null;
  followUpCompletedAt: Date | null;
  followUpCompletionNote: string | null;
  status: "PLANNED" | "IN_PROGRESS" | "FOLLOW_UP" | "COMPLETED" | "CANCELLED";
  startedAt: Date | null;
  endedAt: Date | null;
  dwellMinutes: number | null;
  location: string;
  createdAt: Date;
  updatedAt: Date;
};

export type VisitSerializationClient = {
  id: string;
  businessName: string;
  contactName: string;
  contactDesignation: string;
  email: string;
  phone: string;
  location: string;
  address: string;
  businessType: string;
  clientType: string;
  website: string;
  ownerUserId: string;
  status: "ACTIVE" | "INACTIVE";
};

export type VisitSerializationAllocation = {
  clientId: string;
  catalogCode: string;
};

export function progressForVisitStatus(status: VisitSerializationRecord["status"]): number {
  if (status === "COMPLETED") return 100;
  if (status === "FOLLOW_UP") return 65;
  if (status === "IN_PROGRESS") return 50;
  if (status === "PLANNED") return 25;
  return 0;
}

export function serializeVisit(
  visit: VisitSerializationRecord,
  clientMap: ReadonlyMap<string, VisitSerializationClient>,
  userMap: ReadonlyMap<string, string>,
  allocationMap: ReadonlyMap<string, VisitSerializationAllocation>,
) {
  const client = clientMap.get(visit.clientId);
  const allocation = allocationMap.get(visit.clientId);
  const catalogAction = visit.catalogAction ?? (
    visit.catalogCode
      ? "DISTRIBUTED"
      : visit.visitedWithCatalog
        ? "PRESENTED"
        : "NONE"
  );
  const currentCatalogCode = allocation?.catalogCode ?? null;

  return {
    id: visit.id,
    visitDate: visit.visitDate,
    title: visit.title || visit.purpose,
    purpose: visit.purpose,
    outcome: visit.outcome,
    products: visit.products,
    notes: visit.notes ?? "",
    visitedWithCatalog: visit.visitedWithCatalog ?? catalogAction !== "NONE",
    catalogAction,
    catalogType: visit.catalogType ?? null,
    catalogCode: visit.catalogCode ?? null,
    catalogReceiver: visit.catalogReceiver ?? null,
    catalogDistributionNote: visit.catalogDistributionNote ?? null,
    catalogDistributedAt: visit.catalogDistributedAt?.toISOString() ?? null,
    clientCurrentCatalogCode: currentCatalogCode,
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
      currentCatalogCode,
    } : null,
    nextAction: visit.nextAction ?? null,
    followUpDate: visit.followUpDate ?? null,
    followUpStatus: visit.followUpStatus ?? (visit.status === "FOLLOW_UP" ? "OPEN" : null),
    followUpCompletedAt: visit.followUpCompletedAt?.toISOString() ?? null,
    followUpCompletionNote: visit.followUpCompletionNote ?? null,
    status: visit.status,
    startedAt: visit.startedAt?.toISOString() ?? null,
    endedAt: visit.endedAt?.toISOString() ?? null,
    dwellMinutes: visit.dwellMinutes ?? null,
    progress: progressForVisitStatus(visit.status),
    location: visit.location,
    createdAt: visit.createdAt.toISOString(),
    updatedAt: visit.updatedAt.toISOString(),
    clientId: visit.clientId,
    clientName: client?.businessName ?? "Unknown client",
    userId: visit.userId,
    userName: userMap.get(visit.userId) ?? "Unknown representative",
  };
}
