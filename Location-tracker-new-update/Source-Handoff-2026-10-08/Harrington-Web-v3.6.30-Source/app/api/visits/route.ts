import { randomBytes } from "node:crypto";
import { withTransaction } from "@/db/mysql";
import {
  ActivityLog,
  CatalogAllocation,
  CatalogIssuance,
  CatalogRequest,
  Client,
  AttendanceSession,
  User,
  Visit,
} from "@/db/models";
import { escapeRegex } from "@/lib/normalize";
import { AccessError, getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, normalizeRole, scopedEmployeeIds } from "@/lib/permissions";
import { apiError, requiredText } from "@/lib/api";
import { clampPagination, paginationMeta, paginationRequest, sortDirection } from "@/lib/request";
import { parseJsonBody } from "@/lib/validation";
import { VisitCreateBody, VisitPatchBody } from "@/lib/schemas";
import { createCatalogDistributionRecords } from "@/lib/domain/catalog-distribution";
import { serializeVisit } from "@/lib/domain/visit-serialization";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";
import {
  deriveVisitStatus,
  optionalVisitText,
  parseCatalogInput,
  validDateOnly,
  type CatalogAction,
} from "@/lib/domain/visit-rules";

export const runtime = "nodejs";


export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.VISITS_VIEW);
    const scopedIds = await scopedEmployeeIds(actor);
    const url = new URL(request.url);
    const filter: Record<string, unknown> = {};
    let permittedUserIds: string[] | null = null;
    const selfScope = actor.dataScope === "SELF";
    const teamScope = actor.dataScope === "TEAM";
    if (selfScope) {
      permittedUserIds = [actor.id];
      filter.userId = actor.id;
    } else if (teamScope) {
      permittedUserIds = scopedIds;
      filter.userId = { $in: permittedUserIds };
    }

    const location = url.searchParams.get("location")?.trim();
    if (location && location !== "ALL") filter.location = new RegExp(escapeRegex(location), "i");
    const user = url.searchParams.get("user")?.trim();
    if (user && user !== "ALL" && !selfScope) {
      if (permittedUserIds && !permittedUserIds.includes(user)) {
        return Response.json({ error: "You cannot view visits for this user." }, { status: 403 });
      }
      filter.userId = user;
    }
    const status = url.searchParams.get("status")?.trim();
    if (status && status !== "ALL") filter.status = status;
    const catalog = url.searchParams.get("catalog")?.trim();
    if (catalog === "WITH_CATALOG") filter.visitedWithCatalog = true;
    if (catalog === "DISTRIBUTED") filter.catalogAction = "DISTRIBUTED";
    if (catalog === "WITHOUT_CATALOG") filter.visitedWithCatalog = { $ne: true };
    const from = url.searchParams.get("from")?.trim();
    const to = url.searchParams.get("to")?.trim();
    if (from || to) {
      const visitDate: Record<string, string> = {};
      if (from) visitDate.$gte = from;
      if (to) visitDate.$lte = to;
      filter.visitDate = visitDate;
    }

    const search = url.searchParams.get("search")?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      const [matchingClientIds, matchingUserIds] = await Promise.all([
        Client.find({ $or: [{ businessName: regex }, { contactName: regex }, { phone: regex }, { email: regex }] }).distinct("id"),
        User.find({ $or: [{ name: regex }, { employeeId: regex }, { email: regex }] }).distinct("id"),
      ]);
      filter.$and = [
        ...(Array.isArray(filter.$and) ? filter.$and as Record<string, unknown>[] : []),
        { $or: [
          { title: regex }, { purpose: regex }, { products: regex }, { catalogCode: regex },
          { clientId: { $in: matchingClientIds } }, { userId: { $in: matchingUserIds } },
        ] },
      ];
    }
    const pagination = paginationRequest(url, 20, 100);
    const sortKeyMap: Record<string, string> = { visitDate: "visitDate", title: "title", status: "status", location: "location", createdAt: "createdAt", updatedAt: "updatedAt" };
    const sortKey = sortKeyMap[url.searchParams.get("sortBy") || ""] || "visitDate";
    const total = await Visit.countDocuments(filter);
    const boundedPagination = clampPagination(pagination, total);
    const visitQuery = Visit.find(filter).sort({ [sortKey]: sortDirection(url.searchParams.get("sortDir")), createdAt: -1, id: 1 }).skip(boundedPagination.skip).limit(boundedPagination.limit);
    const visits = await visitQuery.lean();
    const clientIds = [...new Set(visits.map((visit) => visit.clientId))];
    const userIds = [...new Set(visits.map((visit) => visit.userId))];
    const [clients, users, allocations] = await Promise.all([
      Client.find({ id: { $in: clientIds } }).lean(),
      User.find({ id: { $in: userIds } }).lean(),
      CatalogAllocation.find({ clientId: { $in: clientIds } }).lean(),
    ]);
    const clientMap = new Map(clients.map((client) => [client.id, client]));
    const userMap = new Map(users.map((item) => [item.id, item.name]));
    const allocationMap = new Map(allocations.map((item) => [item.clientId, item]));

    return Response.json({
      visits: visits.map((visit) => serializeVisit(visit, clientMap, userMap, allocationMap)),
      pagination: paginationMeta(boundedPagination, total),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.VISITS_CREATE);
    const body = await parseJsonBody(request, VisitCreateBody);
    const clientId = body.clientId;
    const visitDateText = body.visitDate;
    const visitDate = validDateOnly(visitDateText);
    if (!visitDate) return Response.json({ error: "Visit date must be a valid date in YYYY-MM-DD format." }, { status: 400 });
    const purpose = body.purpose;
    const title = body.title || purpose;
    const outcome = body.outcome;
    const products = body.products;
    const notes = optionalVisitText(body.notes, 2000);
    const nextAction = optionalVisitText(body.nextAction, 500);
    const followUpDateText = optionalVisitText(body.followUpDate, 10);
    const followUpDate = followUpDateText ? validDateOnly(followUpDateText) : "";
    if (followUpDateText && !followUpDate) return Response.json({ error: "Follow-up date must be a valid date in YYYY-MM-DD format." }, { status: 400 });
    const userId = actor.dataScope === "SELF"
      ? actor.id
      : typeof body.userId === "string" && body.userId
        ? body.userId
        : actor.id;
    const status = deriveVisitStatus(outcome, nextAction);
    if (status === "FOLLOW_UP" && (!nextAction || !followUpDate)) {
      return Response.json({ error: "Follow-up visits require a next action and due date." }, { status: 400 });
    }

    const validation = await validateVisitAccess(actor, userId, clientId);
    if (validation instanceof Response) return validation;
    const { representative, client } = validation;
    if (status !== "PLANNED" && !body.checkpoint) {
      return Response.json({ error: "A current GPS checkpoint is required to complete a field visit." }, { status: 400 });
    }
    if (status !== "PLANNED" && userId !== actor.id) {
      return Response.json({ error: "Verified field evidence can be recorded only by the representative physically holding this device." }, { status: 403 });
    }
    const attendance = status !== "PLANNED"
      ? await AttendanceSession.findOne({ employeeId: userId, status: "OPEN" }).lean()
      : null;
    if (status !== "PLANNED" && !attendance) return Response.json({ error: "Check in before completing a client visit." }, { status: 409 });
    const location = typeof body.location === "string" && body.location.trim() ? body.location.trim() : client.location;

    const catalogInput = parseCatalogInput(body, client.contactName);
    if (status === "PLANNED" && catalogInput.catalogAction !== "NONE") {
      return Response.json({ error: "A planned future visit cannot record catalog presentation or distribution. Save the plan without catalog activity, then update it after the visit occurs." }, { status: 400 });
    }
    if (catalogInput.catalogAction === "DISTRIBUTED") {
      const allocation = await CatalogAllocation.findOne({ clientId }).lean();
      if (allocation) {
        await recordBlockedCatalogAttempt({
          actorUserId: actor.id,
          clientId,
          requestedBy: userId,
          catalogType: catalogInput.catalogType ?? "Harrington Product Catalog",
          purpose,
          existingCatalogCode: allocation.catalogCode,
        });
        return Response.json({
          error: `One Client, One Catalog control: ${client.businessName} already has catalog ${allocation.catalogCode}. Record this visit as catalog presented or without catalog.`,
          existingCatalogCode: allocation.catalogCode,
        }, { status: 409 });
      }
    }

    const id = crypto.randomUUID();
    const catalogCode = catalogInput.catalogAction === "DISTRIBUTED" ? catalogCodeValue() : null;
    const requestId = catalogInput.catalogAction === "DISTRIBUTED" ? crypto.randomUUID() : null;
    const issuanceId = catalogInput.catalogAction === "DISTRIBUTED" ? crypto.randomUUID() : null;
    const reference = catalogInput.catalogAction === "DISTRIBUTED" ? referenceCode() : null;
    const distributedAt = catalogInput.catalogAction === "DISTRIBUTED" ? new Date() : null;
    const endedAt = status === "PLANNED" ? null : new Date(body.checkpoint!.capturedAt);

    await withTransaction(async (session) => {
      if (body.setClientCoordinates && status !== "PLANNED" && client.latitude == null && client.longitude == null && body.checkpoint!.accuracy <= 50) {
        await Client.updateOne({ id: client.id }, { $set: {
          latitude: body.checkpoint!.latitude,
          longitude: body.checkpoint!.longitude,
          coordinatesSetAt: endedAt,
          coordinatesSetBy: actor.id,
        } }, { session });
        client.latitude = body.checkpoint!.latitude;
        client.longitude = body.checkpoint!.longitude;
      }
      await Visit.create([{
        id,
        clientId,
        userId,
        visitDate,
        title,
        purpose,
        outcome,
        products,
        notes,
        visitedWithCatalog: catalogInput.visitedWithCatalog,
        catalogAction: catalogInput.catalogAction,
        catalogType: catalogInput.catalogType,
        catalogCode,
        catalogReceiver: catalogInput.catalogReceiver,
        catalogDistributionNote: catalogInput.catalogDistributionNote,
        catalogDistributedAt: distributedAt,
        nextAction: nextAction || null,
        followUpDate: followUpDate || null,
        followUpStatus: status === "FOLLOW_UP" ? "OPEN" : null,
        followUpCompletedAt: null,
        followUpCompletionNote: null,
        status,
        startedAt: null,
        endedAt,
        dwellMinutes: null,
        location,
      }], { session });

      if (body.checkpoint && attendance) {
        await writeCheckpoint({
          employeeId: userId,
          source: "VISIT_END",
          visitId: id,
          attendanceSessionId: attendance.id,
          trackingSessionId: attendance.trackingSessionId,
          location: body.checkpoint,
          client,
          userAgent: request.headers.get("user-agent") || "",
        });
        if (catalogInput.catalogAction === "DISTRIBUTED") {
          await writeCheckpoint({
            employeeId: userId,
            source: "CATALOG_DISTRIBUTED",
            visitId: id,
            attendanceSessionId: attendance.id,
            trackingSessionId: attendance.trackingSessionId,
            location: body.checkpoint,
            client,
            userAgent: request.headers.get("user-agent") || "",
          });
        }
      }

      await ActivityLog.create([{
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: status === "PLANNED" ? "VISIT_PLANNED" : "VISIT_CREATED",
        entityType: "visit",
        entityId: id,
        detail: `${status === "PLANNED" ? "Planned" : "Recorded"} “${title}” with ${client.businessName} for ${representative.name}`,
      }], { session });

      if (catalogInput.catalogAction === "PRESENTED") {
        await ActivityLog.create([{
          id: crypto.randomUUID(),
          actorUserId: actor.id,
          action: "CATALOG_PRESENTED",
          entityType: "visit",
          entityId: id,
          detail: `Catalog was carried or presented during the visit to ${client.businessName}; no catalog allocation was created.`,
        }], { session });
      }

      if (catalogInput.catalogAction === "DISTRIBUTED" && requestId && issuanceId && catalogCode && reference) {
        await createCatalogDistributionRecords({
          requestId,
          issuanceId,
          clientId,
          requestedBy: userId,
          issuedBy: userId,
          actorUserId: actor.id,
          visitId: id,
          reference,
          catalogCode,
          catalogType: catalogInput.catalogType ?? "Harrington Product Catalog",
          purpose: `Distributed during visit: ${purpose}`,
          receiverName: catalogInput.catalogReceiver,
          distributionNote: catalogInput.catalogDistributionNote,
          distributedAt: distributedAt ?? new Date(),
          activityDetail: `Distributed catalog ${catalogCode} to ${client.businessName} during visit ${title}. One Client, One Catalog allocation created.`,
        }, session);
      }
    });

    return Response.json({
      visit: {
        id,
        clientId,
        userId,
        visitDate,
        title,
        purpose,
        outcome,
        products,
        notes,
        visitedWithCatalog: catalogInput.visitedWithCatalog,
        catalogAction: catalogInput.catalogAction,
        catalogType: catalogInput.catalogType,
        catalogCode,
        catalogReceiver: catalogInput.catalogReceiver,
        catalogDistributionNote: catalogInput.catalogDistributionNote,
        catalogDistributedAt: distributedAt?.toISOString() ?? null,
        nextAction: nextAction || null,
        followUpDate: followUpDate || null,
        followUpStatus: status === "FOLLOW_UP" ? "OPEN" : null,
        status,
        location,
      },
      catalog: catalogCode ? { catalogCode, reference, status: "ISSUED" } : null,
    }, { status: 201 });
  } catch (error) {
    if (isDuplicateKey(error)) {
      return Response.json({ error: "One Client, One Catalog control stopped a duplicate catalog distribution. The visit was not saved; choose Presented only or No catalog and submit again." }, { status: 409 });
    }
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.VISITS_UPDATE);
    const body = await parseJsonBody(request, VisitPatchBody);
    const id = body.id;
    const existing = await Visit.findOne({ id }).lean();
    if (!existing) return Response.json({ error: "Visit not found." }, { status: 404 });
    const accessError = await canManageVisit(actor, existing.userId);
    if (accessError) return accessError;

    const clientId = typeof body.clientId === "string" ? requiredText(body.clientId, "Client") : existing.clientId;
    const userId = actor.dataScope === "SELF"
      ? actor.id
      : typeof body.userId === "string" && body.userId
        ? body.userId
        : existing.userId;
    const visitDateText = typeof body.visitDate === "string" ? requiredText(body.visitDate, "Visit date") : existing.visitDate;
    const visitDate = validDateOnly(visitDateText);
    if (!visitDate) return Response.json({ error: "Visit date must be a valid date in YYYY-MM-DD format." }, { status: 400 });
    const purpose = typeof body.purpose === "string" ? requiredText(body.purpose, "Purpose") : existing.purpose;
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 160) : (existing.title || purpose);
    const outcome = typeof body.outcome === "string" ? requiredText(body.outcome, "Outcome") : existing.outcome;
    const products = typeof body.products === "string" ? requiredText(body.products, "Products") : existing.products;
    const notes = typeof body.notes === "string" ? optionalVisitText(body.notes, 2000) : existing.notes;
    const nextAction = typeof body.nextAction === "string" ? optionalVisitText(body.nextAction, 500) : (existing.nextAction ?? "");
    const followUpDateText = typeof body.followUpDate === "string" ? optionalVisitText(body.followUpDate, 10) : (existing.followUpDate ?? "");
    const followUpDate = followUpDateText ? validDateOnly(followUpDateText) : "";
    if (followUpDateText && !followUpDate) return Response.json({ error: "Follow-up date must be a valid date in YYYY-MM-DD format." }, { status: 400 });
    let status = typeof body.status === "string" && ["PLANNED", "IN_PROGRESS", "FOLLOW_UP", "COMPLETED", "CANCELLED"].includes(body.status)
      ? body.status as "PLANNED" | "IN_PROGRESS" | "FOLLOW_UP" | "COMPLETED" | "CANCELLED"
      : deriveVisitStatus(outcome, nextAction);
    if (status !== "CANCELLED" && outcome === "Planned") status = "PLANNED";
    if (status === "FOLLOW_UP" && (!nextAction || !followUpDate)) {
      return Response.json({ error: "Follow-up visits require a next action and due date." }, { status: 400 });
    }

    const validation = await validateVisitAccess(actor, userId, clientId, existing.clientId);
    if (validation instanceof Response) return validation;
    const { client } = validation;
    const completingInProgress = existing.status === "IN_PROGRESS" && ["FOLLOW_UP", "COMPLETED"].includes(status);
    if (completingInProgress && !body.checkpoint) {
      return Response.json({ error: "A current GPS checkpoint is required to end this visit." }, { status: 400 });
    }
    if (completingInProgress && userId !== actor.id) {
      return Response.json({ error: "Only the representative who started this visit can submit its verified end checkpoint." }, { status: 403 });
    }
    const attendance = completingInProgress
      ? await AttendanceSession.findOne({ employeeId: userId, status: "OPEN" }).lean()
      : null;
    if (completingInProgress && !attendance) return Response.json({ error: "The attendance session must remain open until the visit ends." }, { status: 409 });
    const location = typeof body.location === "string" && body.location.trim() ? body.location.trim() : client.location;
    const existingAction = (existing.catalogAction ?? (existing.catalogCode ? "DISTRIBUTED" : existing.visitedWithCatalog ? "PRESENTED" : "NONE")) as CatalogAction;
    const catalogInput = parseCatalogInput(body, client.contactName, {
      visitedWithCatalog: existing.visitedWithCatalog ?? existingAction !== "NONE",
      catalogAction: existingAction,
      catalogType: existing.catalogType ?? null,
      catalogReceiver: existing.catalogReceiver ?? null,
      catalogDistributionNote: existing.catalogDistributionNote ?? null,
    });
    if (status === "PLANNED" && catalogInput.catalogAction !== "NONE") {
      return Response.json({ error: "A planned future visit cannot record catalog presentation or distribution." }, { status: 400 });
    }

    if (existingAction === "DISTRIBUTED" && clientId !== existing.clientId) {
      return Response.json({ error: "A visit that created a catalog allocation cannot be moved to another client. This preserves One Client, One Catalog history." }, { status: 409 });
    }
    if (existingAction === "DISTRIBUTED" && userId !== existing.userId) {
      return Response.json({ error: "A visit that distributed a catalog cannot be reassigned to another representative. The original distribution owner remains protected." }, { status: 409 });
    }
    if (existingAction === "DISTRIBUTED" && catalogInput.catalogAction !== "DISTRIBUTED") {
      return Response.json({ error: "Catalog distribution history cannot be removed from a visit. Use catalog control for a managed replacement or revocation." }, { status: 409 });
    }

    const addingDistribution = existingAction !== "DISTRIBUTED" && catalogInput.catalogAction === "DISTRIBUTED";
    if (addingDistribution && !body.checkpoint) {
      return Response.json({ error: "A current GPS checkpoint is required when a catalog is distributed in the field." }, { status: 400 });
    }
    if (addingDistribution && userId !== actor.id) {
      return Response.json({ error: "Catalog handover evidence can be recorded only by the representative physically holding this device." }, { status: 403 });
    }
    if (addingDistribution) {
      const allocation = await CatalogAllocation.findOne({ clientId }).lean();
      if (allocation) {
        await recordBlockedCatalogAttempt({
          actorUserId: actor.id,
          clientId,
          requestedBy: userId,
          catalogType: catalogInput.catalogType ?? "Harrington Product Catalog",
          purpose,
          existingCatalogCode: allocation.catalogCode,
        });
        return Response.json({ error: `One Client, One Catalog control: this client already has catalog ${allocation.catalogCode}.` }, { status: 409 });
      }
    }

    const newCatalogCode = addingDistribution ? catalogCodeValue() : (existing.catalogCode ?? null);
    const distributedAt = addingDistribution ? new Date() : (existing.catalogDistributedAt ?? null);
    const requestId = addingDistribution ? crypto.randomUUID() : null;
    const issuanceId = addingDistribution ? crypto.randomUUID() : null;
    const reference = addingDistribution ? referenceCode() : null;
    const checkpointAttendance = attendance ?? (addingDistribution
      ? await AttendanceSession.findOne({ employeeId: userId, status: "OPEN" }).lean()
      : null);
    if (addingDistribution && !checkpointAttendance) return Response.json({ error: "Check in before recording a catalog handover." }, { status: 409 });
    const endedAt = completingInProgress ? new Date(body.checkpoint!.capturedAt) : existing.endedAt;
    const dwellMinutes = completingInProgress && existing.startedAt
      ? Math.max(0, Math.round((endedAt!.getTime() - existing.startedAt.getTime()) / 60_000))
      : existing.dwellMinutes;

    await withTransaction(async (session) => {
      const visitUpdate = await Visit.updateOne(completingInProgress ? { id, status: "IN_PROGRESS" } : { id }, { $set: {
        clientId,
        userId,
        visitDate,
        title,
        purpose,
        outcome,
        products,
        location,
        notes,
        visitedWithCatalog: catalogInput.visitedWithCatalog,
        catalogAction: catalogInput.catalogAction,
        catalogType: catalogInput.catalogType,
        catalogCode: newCatalogCode,
        catalogReceiver: catalogInput.catalogReceiver,
        catalogDistributionNote: catalogInput.catalogDistributionNote,
        catalogDistributedAt: distributedAt,
        nextAction: nextAction || null,
        followUpDate: followUpDate || null,
        followUpStatus: status === "FOLLOW_UP" ? (existing.followUpStatus === "COMPLETED" ? "COMPLETED" : "OPEN") : null,
        followUpCompletedAt: status === "FOLLOW_UP" ? existing.followUpCompletedAt : null,
        followUpCompletionNote: status === "FOLLOW_UP" ? existing.followUpCompletionNote : null,
        status,
        endedAt,
        dwellMinutes,
      } }, { session, runValidators: true });
      if (visitUpdate.modifiedCount !== 1) {
        throw new AccessError("This visit changed while you were submitting it. Refresh before trying again.", 409);
      }

      if (completingInProgress && body.checkpoint && checkpointAttendance) {
        await writeCheckpoint({
          employeeId: userId,
          source: "VISIT_END",
          visitId: id,
          attendanceSessionId: checkpointAttendance.id,
          trackingSessionId: checkpointAttendance.trackingSessionId,
          location: body.checkpoint,
          client,
          userAgent: request.headers.get("user-agent") || "",
        });
      }
      if (addingDistribution && body.checkpoint && checkpointAttendance) {
        await writeCheckpoint({
          employeeId: userId,
          source: "CATALOG_DISTRIBUTED",
          visitId: id,
          attendanceSessionId: checkpointAttendance.id,
          trackingSessionId: checkpointAttendance.trackingSessionId,
          location: body.checkpoint,
          client,
          userAgent: request.headers.get("user-agent") || "",
        });
      }

      if (existingAction === "DISTRIBUTED") {
        await CatalogRequest.updateOne(
          { visitId: id },
          { $set: {
            catalogType: catalogInput.catalogType ?? "Harrington Product Catalog",
            purpose: `Distributed during visit: ${purpose}`,
            resolutionNote: catalogInput.catalogDistributionNote || "Distributed and verified from client visit record",
          } },
          { session },
        );
        await CatalogIssuance.updateOne(
          { visitId: id, status: "ACTIVE" },
          { $set: { receiverName: catalogInput.catalogReceiver, distributionNote: catalogInput.catalogDistributionNote } },
          { session },
        );
      }

      if (addingDistribution && requestId && issuanceId && newCatalogCode && reference) {
        await createCatalogDistributionRecords({
          requestId,
          issuanceId,
          clientId,
          requestedBy: userId,
          issuedBy: userId,
          actorUserId: actor.id,
          visitId: id,
          reference,
          catalogCode: newCatalogCode,
          catalogType: catalogInput.catalogType ?? "Harrington Product Catalog",
          purpose: `Distributed during visit: ${purpose}`,
          receiverName: catalogInput.catalogReceiver,
          distributionNote: catalogInput.catalogDistributionNote,
          distributedAt: distributedAt ?? new Date(),
          activityDetail: `Catalog ${newCatalogCode} distributed during updated visit “${title}”.`,
        }, session);
      }

      await ActivityLog.create([{
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "VISIT_UPDATED",
        entityType: "visit",
        entityId: id,
        detail: `Updated visit “${title}”`,
      }], { session });
    });

    return Response.json({ ok: true, visit: {
      id,
      clientId,
      userId,
      visitDate,
      title,
      purpose,
      outcome,
      products,
      location,
      notes,
      visitedWithCatalog: catalogInput.visitedWithCatalog,
      catalogAction: catalogInput.catalogAction,
      catalogType: catalogInput.catalogType,
      catalogCode: newCatalogCode,
      catalogReceiver: catalogInput.catalogReceiver,
      catalogDistributionNote: catalogInput.catalogDistributionNote,
      catalogDistributedAt: distributedAt?.toISOString() ?? null,
      nextAction: nextAction || null,
      followUpDate: followUpDate || null,
      status,
    } });
  } catch (error) {
    if (isDuplicateKey(error)) return Response.json({ error: "One Client, One Catalog control stopped a duplicate catalog distribution." }, { status: 409 });
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.VISITS_CANCEL);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const url = new URL(request.url);
    const id = (typeof body.id === "string" ? body.id : url.searchParams.get("id"))?.trim();
    if (!id) return Response.json({ error: "Visit ID is required." }, { status: 400 });
    const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 300) : "Cancelled from visit management";
    const existing = await Visit.findOne({ id }).lean();
    if (!existing) return Response.json({ error: "Visit not found." }, { status: 404 });
    const accessError = await canManageVisit(actor, existing.userId);
    if (accessError) return accessError;
    if (existing.status === "CANCELLED") {
      return Response.json({ ok: true, cancelled: true, status: "CANCELLED", idempotent: true });
    }

    await withTransaction(async (session) => {
      await Visit.updateOne({ id }, { $set: {
        status: "CANCELLED",
        outcome: "Cancelled",
        notes: existing.notes ? `${existing.notes}\nCancellation: ${reason}` : `Cancellation: ${reason}`,
        followUpStatus: existing.followUpStatus === "OPEN" ? "CANCELLED" : existing.followUpStatus,
      } }, { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "VISIT_CANCELLED",
        entityType: "visit",
        entityId: id,
        detail: `Cancelled visit “${existing.title || existing.purpose}”: ${reason}${existing.catalogAction === "DISTRIBUTED" ? ". Catalog allocation remains preserved." : ""}`,
      }], { session });
    });
    return Response.json({ ok: true, cancelled: true, status: "CANCELLED", catalogHistoryPreserved: existing.catalogAction === "DISTRIBUTED" });
  } catch (error) {
    return apiError(error);
  }
}

async function validateVisitAccess(actor: Awaited<ReturnType<typeof getActor>>, userId: string, clientId: string, allowInactiveClientId?: string) {
  const [representative, client] = await Promise.all([
    User.findOne({ id: userId }).lean(),
    Client.findOne({ id: clientId }).lean(),
  ]);
  const representativeRole = normalizeRole(representative?.roleKey || representative?.role);
  if (!representative || !["ADMIN", "SALES_USER", "SALES_MANAGER"].includes(representativeRole) || representative.status !== "ACTIVE") {
    return Response.json({ error: "Choose an active authorized sales representative for this visit." }, { status: 400 });
  }
  if (actor.role === "ADMIN" && ["ADMIN", "SALES_MANAGER"].includes(representativeRole) && representative.id !== actor.id) {
    return Response.json({ error: "Admins may record visits for themselves or Sales Users only." }, { status: 403 });
  }
  const scopedIds = actor.dataScope === "ORGANIZATION" ? null : await scopedEmployeeIds(actor);
  if (actor.dataScope === "SELF" && representative.id !== actor.id) {
    return Response.json({ error: "You can record visits only as yourself." }, { status: 403 });
  }
  if (actor.dataScope === "TEAM" && !scopedIds?.includes(representative.id)) {
    return Response.json({ error: "Representative is outside your assigned team." }, { status: 403 });
  }
  if (!client) return Response.json({ error: "Client not found." }, { status: 404 });
  if (client.status !== "ACTIVE" && client.id !== allowInactiveClientId) {
    return Response.json({ error: "The selected client is inactive. Existing visits may be corrected, but new visits cannot be assigned to an inactive client." }, { status: 409 });
  }
  if (actor.dataScope === "SELF" && client.ownerUserId !== actor.id) {
    return Response.json({ error: "You can record visits for your assigned clients only." }, { status: 403 });
  }
  if (actor.dataScope === "TEAM" && !scopedIds?.includes(client.ownerUserId)) {
    return Response.json({ error: "Client is outside your assigned team." }, { status: 403 });
  }
  return { representative, client };
}

async function canManageVisit(actor: Awaited<ReturnType<typeof getActor>>, ownerUserId: string): Promise<Response | null> {
  if (actor.dataScope === "ORGANIZATION" || actor.id === ownerUserId) return null;
  if (actor.dataScope === "SELF") return Response.json({ error: "You can update only your own visits." }, { status: 403 });
  if (actor.dataScope === "TEAM") {
    const scopedIds = await scopedEmployeeIds(actor);
    if (scopedIds.includes(ownerUserId)) return null;
    return Response.json({ error: "Visit is outside your assigned team." }, { status: 403 });
  }
  return Response.json({ error: "You cannot update this visit." }, { status: 403 });
}

function catalogCodeValue(): string {
  return `CAT-${new Date().getFullYear().toString().slice(-2)}-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function referenceCode(): string {
  return `HCT-VIS-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

async function recordBlockedCatalogAttempt(input: {
  actorUserId: string;
  clientId: string;
  requestedBy: string;
  catalogType: string;
  purpose: string;
  existingCatalogCode: string;
}): Promise<void> {
  const now = new Date();
  const id = crypto.randomUUID();
  await CatalogRequest.create({
    id,
    reference: referenceCode(),
    clientId: input.clientId,
    requestedBy: input.requestedBy,
    visitId: null,
    distributionSource: "CLIENT_VISIT",
    catalogType: input.catalogType,
    purpose: `Blocked duplicate distribution attempt: ${input.purpose}`,
    status: "BLOCKED",
    duplicateReason: `Client already has catalog ${input.existingCatalogCode}.`,
    resolutionNote: "Automatically blocked by One Client, One Catalog control.",
    resolvedAt: now,
  });
  await ActivityLog.create({
    id: crypto.randomUUID(),
    actorUserId: input.actorUserId,
    action: "CATALOG_DUPLICATE_BLOCKED",
    entityType: "catalog_request",
    entityId: id,
    detail: `Blocked duplicate catalog distribution because ${input.existingCatalogCode} is already allocated to the client.`,
  });
}


function isDuplicateKey(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const databaseError = error as { code?: number | string; errno?: number };
  return databaseError.code === 11000 || databaseError.code === "ER_DUP_ENTRY" || databaseError.errno === 1062;
}
