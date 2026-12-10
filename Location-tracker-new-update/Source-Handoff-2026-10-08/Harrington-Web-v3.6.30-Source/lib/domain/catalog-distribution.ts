import { randomUUID } from "node:crypto";
import type { SqlSession } from "@/db/mysql";
import { ActivityLog, CatalogAllocation, CatalogIssuance, CatalogRequest } from "@/db/models";

export type CatalogDistributionRecordInput = {
  requestId: string;
  issuanceId: string;
  clientId: string;
  requestedBy: string;
  issuedBy: string;
  actorUserId: string;
  visitId: string;
  reference: string;
  catalogCode: string;
  catalogType: string;
  purpose: string;
  receiverName: string | null;
  distributionNote: string | null;
  distributedAt: Date;
  activityDetail: string;
};

/**
 * Creates the authoritative catalog request, issuance, and one-per-client
 * allocation inside the caller's MySQL transaction. The unique key for
 * CatalogAllocation.clientId is the final concurrency barrier.
 */
export async function createCatalogDistributionRecords(
  input: CatalogDistributionRecordInput,
  session: SqlSession,
): Promise<void> {
  await CatalogRequest.create([{
    id: input.requestId,
    reference: input.reference,
    clientId: input.clientId,
    requestedBy: input.requestedBy,
    visitId: input.visitId,
    distributionSource: "CLIENT_VISIT",
    catalogType: input.catalogType,
    purpose: input.purpose,
    status: "ISSUED",
    duplicateReason: null,
    resolutionNote: input.distributionNote || "Distributed and verified from client visit record",
    resolvedAt: input.distributedAt,
  }], { session });

  await CatalogIssuance.create([{
    id: input.issuanceId,
    clientId: input.clientId,
    requestId: input.requestId,
    visitId: input.visitId,
    catalogCode: input.catalogCode,
    issuedBy: input.issuedBy,
    isReplacement: false,
    replacementReason: null,
    receiverName: input.receiverName,
    distributionNote: input.distributionNote,
    status: "ACTIVE",
    issuedAt: input.distributedAt,
  }], { session });

  await CatalogAllocation.create([{
    clientId: input.clientId,
    currentIssuanceId: input.issuanceId,
    catalogCode: input.catalogCode,
    sourceVisitId: input.visitId,
    allocatedAt: input.distributedAt,
    updatedAt: input.distributedAt,
  }], { session });

  await ActivityLog.create([{
    id: randomUUID(),
    actorUserId: input.actorUserId,
    action: "CATALOG_DISTRIBUTED",
    entityType: "visit",
    entityId: input.visitId,
    detail: input.activityDetail,
  }], { session });
}
