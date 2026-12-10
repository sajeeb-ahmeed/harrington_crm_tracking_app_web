import { withTransaction } from "@/db/mysql";
import { ActivityLog, CatalogAllocation, CatalogIssuance, Client, User, Visit } from "@/db/models";
import { AccessError, getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, isSalesRole, scopedEmployeeIds } from "@/lib/permissions";
import { apiError, requiredText } from "@/lib/api";
import { clampPagination, paginationMeta, paginationRequest, sortDirection } from "@/lib/request";
import { normalizeBusinessName, normalizeEmail, normalizePhone, normalizeLabel, similarity, escapeRegex } from "@/lib/normalize";
import { parseJsonBody } from "@/lib/validation";
import { ClientCreateBody, ClientPatchBody } from "@/lib/schemas";
import { businessBoundary, configuredBusinessTimeZone } from "@/lib/domain/business-time";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CLIENTS_VIEW);
    const scopedIds = await scopedEmployeeIds(actor);
    const url = new URL(request.url);
    const filter: Record<string, unknown> = {};
    const selfScope = actor.dataScope === "SELF";
    const teamScope = actor.dataScope === "TEAM";
    if (selfScope) filter.ownerUserId = actor.id;
    else if (teamScope) filter.ownerUserId = { $in: scopedIds };

    const search = url.searchParams.get("search")?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { businessName: regex },
        { email: regex },
        { phone: regex },
        { contactName: regex },
        { businessType: regex },
        { clientType: regex },
      ];
    }
    const location = url.searchParams.get("location")?.trim();
    if (location && location !== "ALL") filter.location = new RegExp(escapeRegex(location), "i");
    const owner = url.searchParams.get("owner")?.trim();
    if (owner && owner !== "ALL" && !selfScope) {
      if (teamScope && !scopedIds.includes(owner)) return Response.json({ error: "Sales owner is outside your authorized team." }, { status: 403 });
      filter.ownerUserId = owner;
    }
    const from = url.searchParams.get("from")?.trim();
    const to = url.searchParams.get("to")?.trim();
    if (from || to) {
      const timeZone = await configuredBusinessTimeZone();
      const createdAt: Record<string, Date> = {};
      if (from) createdAt.$gte = businessBoundary(from, false, timeZone);
      if (to) createdAt.$lte = businessBoundary(to, true, timeZone);
      filter.createdAt = createdAt;
    }

    const catalogFilter = url.searchParams.get("catalog")?.trim();
    if (catalogFilter === "ISSUED" || catalogFilter === "NOT_ISSUED") {
      const allocatedClientIds = await CatalogAllocation.distinct("clientId");
      filter.id = catalogFilter === "ISSUED" ? { $in: allocatedClientIds } : { $nin: allocatedClientIds };
    }
    const pagination = paginationRequest(url, 20, 100);
    const sortKeyMap: Record<string, string> = { businessName: "businessName", contactName: "contactName", location: "location", clientType: "clientType", createdAt: "createdAt", updatedAt: "updatedAt" };
    const sortKey = sortKeyMap[url.searchParams.get("sortBy") || ""] || "createdAt";
    const total = await Client.countDocuments(filter);
    const boundedPagination = clampPagination(pagination, total);
    const clientQuery = Client.find(filter).sort({ [sortKey]: sortDirection(url.searchParams.get("sortDir")), id: 1 }).skip(boundedPagination.skip).limit(boundedPagination.limit);
    const clients = await clientQuery.lean();
    const clientIds = clients.map((client) => client.id);
    const [owners, issuances, visitStats] = await Promise.all([
      User.find({ id: { $in: [...new Set(clients.map((client) => client.ownerUserId))] } }).lean(),
      CatalogIssuance.find({ clientId: { $in: clientIds }, status: "ACTIVE" }).sort({ issuedAt: -1 }).lean(),
      Visit.aggregate<{ _id: string; visitCount: number; lastVisit: string | null }>([
        { $match: { clientId: { $in: clientIds } } },
        { $group: {
          _id: "$clientId",
          visitCount: { $sum: 1 },
          lastVisit: { $max: { $cond: [{ $ne: ["$status", "PLANNED"] }, "$visitDate", null] } },
        } },
      ]),
    ]);
    const ownerMap = new Map(owners.map((ownerItem) => [ownerItem.id, ownerItem.name]));
    const issuanceMap = new Map<string, (typeof issuances)[number]>();
    for (const issuance of issuances) if (!issuanceMap.has(issuance.clientId)) issuanceMap.set(issuance.clientId, issuance);
    const visitStatsMap = new Map(visitStats.map((item) => [item._id, item]));

    const rows = clients.map((client) => {
        const issuance = issuanceMap.get(client.id);
        const stats = visitStatsMap.get(client.id);
        const lastVisit = stats?.lastVisit ?? null;
        return {
          id: client.id,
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
          notes: client.notes ?? "",
          ownerUserId: client.ownerUserId,
          latitude: client.latitude ?? null,
          longitude: client.longitude ?? null,
          geofenceRadiusMeters: client.geofenceRadiusMeters ?? 150,
          coordinatesSetAt: client.coordinatesSetAt?.toISOString() ?? null,
          ownerName: ownerMap.get(client.ownerUserId) ?? "Unknown",
          status: client.status,
          createdAt: client.createdAt.toISOString(),
          updatedAt: client.updatedAt.toISOString(),
          catalogCode: issuance?.catalogCode ?? null,
          catalogIssuedAt: issuance?.issuedAt?.toISOString() ?? null,
          lastVisit,
          visitCount: stats?.visitCount ?? 0,
        };
      });

    return Response.json({ clients: rows, pagination: paginationMeta(boundedPagination, total) });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CLIENTS_CREATE);
    const scopedIds = await scopedEmployeeIds(actor);
    const body = await parseJsonBody(request, ClientCreateBody);
    const businessName = body.businessName;
    const contactName = body.contactName;
    const email = normalizeEmail(body.email);
    const phone = normalizePhone(body.phone);
    const location = normalizeLabel(body.location);
    const address = body.address;
    const businessType = body.businessType;
    const clientType = body.clientType;
    if (!ALLOWED_CLIENT_TYPES.has(clientType)) return Response.json({ error: "Client type must be either Potential or Non Potential." }, { status: 400 });
    const contactDesignation = body.contactDesignation;
    const website = body.website;
    const notes = body.notes;
    const latitude = body.latitude ?? null;
    const longitude = body.longitude ?? null;
    const geofenceRadiusMeters = body.geofenceRadiusMeters ?? 150;

    if (!/^\S+@\S+\.\S+$/.test(email)) return Response.json({ error: "Enter a valid email." }, { status: 400 });
    if (phone.length < 11) return Response.json({ error: "Enter a valid phone number." }, { status: 400 });

    const selfScope = actor.dataScope === "SELF";
    const teamScope = actor.dataScope === "TEAM";
    const ownerUserId = selfScope ? actor.id : requiredText(body.ownerUserId, "Sales owner");
    if (teamScope && !scopedIds.includes(ownerUserId)) {
      return Response.json({ error: "Choose a Sales User from your assigned team." }, { status: 403 });
    }
    if (!selfScope) {
      const owner = await User.findOne({ id: ownerUserId }).lean();
      if (!owner || !isSalesRole(owner.roleKey || owner.role) || owner.status !== "ACTIVE") {
        return Response.json({ error: "Choose an active Sales User as the client owner." }, { status: 400 });
      }
    }

    const normalizedName = normalizeBusinessName(businessName);
    const normalizedEmail = normalizeEmail(email);
    const normalizedPhone = normalizePhone(phone);
    const exact = await Client.findOne({
      $or: [{ normalizedName }, { normalizedEmail }, { normalizedPhone }],
    }).lean();
    if (exact) {
      const canViewDuplicate = actor.dataScope === "ORGANIZATION" || scopedIds.includes(exact.ownerUserId);
      return Response.json(canViewDuplicate ? {
        error: `This client matches the existing profile “${exact.businessName}”. Open the existing client instead of creating a duplicate.`,
        duplicateClientId: exact.id,
      } : {
        error: "A matching client already exists outside your authorized client scope. Ask an authorized manager to review the existing record.",
      }, { status: 409 });
    }

    const candidates = await Client.find({ location: new RegExp(`^${escapeRegex(location)}$`, "i") }).limit(50).lean();
    const similar = candidates.find((candidate) => similarity(candidate.normalizedName, normalizedName) >= 0.88);
    if (similar) {
      const canViewDuplicate = actor.dataScope === "ORGANIZATION" || scopedIds.includes(similar.ownerUserId);
      return Response.json(canViewDuplicate ? {
        error: `A similar client profile already exists: “${similar.businessName}”. Verify the record before creating another client.`,
        duplicateClientId: similar.id,
      } : {
        error: "A similar client already exists outside your authorized client scope. Ask an authorized manager to review the existing record.",
      }, { status: 409 });
    }

    const id = crypto.randomUUID();
    await withTransaction(async (session) => {
      if (!selfScope) {
        const currentOwner = await User.findOne({ id: ownerUserId, status: "ACTIVE" }).session(session).lean();
        if (!currentOwner || !isSalesRole(currentOwner.roleKey || currentOwner.role)) {
          throw new AccessError("The selected Sales User is no longer active. Refresh and choose another owner.", 409);
        }
      }
      await Client.create([{
        id,
        businessName,
        normalizedName,
        contactName,
        email,
        normalizedEmail,
        phone,
        normalizedPhone,
        location,
        address,
        businessType,
        clientType,
        contactDesignation,
        website,
        notes,
        ownerUserId,
        latitude,
        longitude,
        geofenceRadiusMeters,
        coordinatesSetAt: latitude != null && longitude != null ? new Date() : null,
        coordinatesSetBy: latitude != null && longitude != null ? actor.id : null,
        status: "ACTIVE",
      }], { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "CLIENT_CREATED",
        entityType: "client",
        entityId: id,
        detail: `Created client profile ${businessName}. No catalog was assigned during client creation.`,
      }], { session });
    });

    return Response.json({
      client: {
        id,
        businessName,
        contactName,
        contactDesignation,
        email,
        phone,
        location,
        address,
        businessType,
        clientType,
        website,
        notes,
        ownerUserId,
        latitude,
        longitude,
        geofenceRadiusMeters,
        status: "ACTIVE",
        catalogCode: null,
      },
      message: "Client profile created. Catalog distribution is recorded only from a client visit.",
    }, { status: 201 });
  } catch (error) {
    if (isDuplicateKey(error)) return Response.json({ error: "A client with the same normalized name, email, or phone already exists." }, { status: 409 });
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CLIENTS_UPDATE);
    const scopedIds = await scopedEmployeeIds(actor);
    const body = await parseJsonBody(request, ClientPatchBody);
    const id = body.id;
    const existing = await Client.findOne({ id }).lean();
    if (!existing) return Response.json({ error: "Client not found." }, { status: 404 });
    const selfScope = actor.dataScope === "SELF";
    const teamScope = actor.dataScope === "TEAM";
    if (selfScope && existing.ownerUserId !== actor.id) {
      return Response.json({ error: "You can update only your assigned clients." }, { status: 403 });
    }
    if (teamScope && !scopedIds.includes(existing.ownerUserId)) {
      return Response.json({ error: "This client is outside your assigned team." }, { status: 403 });
    }

    const businessName = typeof body.businessName === "string" ? requiredText(body.businessName, "Business name") : existing.businessName;
    const contactName = typeof body.contactName === "string" ? requiredText(body.contactName, "Client name / contact person") : existing.contactName;
    const email = typeof body.email === "string" ? normalizeEmail(requiredText(body.email, "Email")) : existing.email;
    const phone = typeof body.phone === "string" ? normalizePhone(requiredText(body.phone, "Phone")) : existing.phone;
    const location = typeof body.location === "string" ? normalizeLabel(requiredText(body.location, "Location")) : existing.location;
    const address = typeof body.address === "string" ? requiredText(body.address, "Address") : existing.address;
    const businessType = typeof body.businessType === "string" ? requiredText(body.businessType, "Business type") : (existing.businessType || existing.clientType);
    const requestedClientType = typeof body.clientType === "string" ? requiredText(body.clientType, "Client type") : normalizeClientType(existing.clientType);
    if (!ALLOWED_CLIENT_TYPES.has(requestedClientType)) return Response.json({ error: "Client type must be either Potential or Non Potential." }, { status: 400 });
    const clientType = requestedClientType;
    const contactDesignation = typeof body.contactDesignation === "string" ? optionalText(body.contactDesignation, 120) : (existing.contactDesignation ?? "");
    const website = typeof body.website === "string" ? optionalText(body.website, 240) : (existing.website ?? "");
    const notes = typeof body.notes === "string" ? optionalText(body.notes, 1200) : (existing.notes ?? "");
    const status = body.status === "INACTIVE" ? "INACTIVE" : body.status === "ACTIVE" ? "ACTIVE" : existing.status;
    const latitude = body.latitude !== undefined ? body.latitude : existing.latitude;
    const longitude = body.longitude !== undefined ? body.longitude : existing.longitude;
    const geofenceRadiusMeters = body.geofenceRadiusMeters ?? existing.geofenceRadiusMeters ?? 150;
    const coordinatesChanged = latitude !== existing.latitude || longitude !== existing.longitude;
    let ownerUserId = existing.ownerUserId;
    if (typeof body.ownerUserId === "string" && !selfScope) ownerUserId = requiredText(body.ownerUserId, "Sales owner");
    if (teamScope && !scopedIds.includes(ownerUserId)) return Response.json({ error: "Sales owner is outside your assigned team." }, { status: 403 });

    if (!/^\S+@\S+\.\S+$/.test(email)) return Response.json({ error: "Enter a valid email." }, { status: 400 });
    if (phone.length < 11) return Response.json({ error: "Enter a valid phone number." }, { status: 400 });
    if (ownerUserId !== existing.ownerUserId || !selfScope) {
      const owner = await User.findOne({ id: ownerUserId }).lean();
      if (!owner || !isSalesRole(owner.roleKey || owner.role) || owner.status !== "ACTIVE") {
        return Response.json({ error: "Choose an active Sales User as the client owner." }, { status: 400 });
      }
    }

    const normalizedName = normalizeBusinessName(businessName);
    const normalizedEmail = normalizeEmail(email);
    const normalizedPhone = normalizePhone(phone);
    const duplicate = await Client.findOne({
      id: { $ne: id },
      $or: [{ normalizedName }, { normalizedEmail }, { normalizedPhone }],
    }).lean();
    if (duplicate) {
      const canViewDuplicate = actor.dataScope === "ORGANIZATION" || scopedIds.includes(duplicate.ownerUserId);
      return Response.json({
        error: canViewDuplicate
          ? `These details match the existing client “${duplicate.businessName}”. Use the existing record instead.`
          : "These details match a client outside your authorized client scope. Ask an authorized manager to review the existing record.",
      }, { status: 409 });
    }

    await withTransaction(async (session) => {
      if (!selfScope) {
        const currentOwner = await User.findOne({ id: ownerUserId, status: "ACTIVE" }).session(session).lean();
        if (!currentOwner || !isSalesRole(currentOwner.roleKey || currentOwner.role)) {
          throw new AccessError("The selected Sales User is no longer active. Refresh and choose another owner.", 409);
        }
      }
      await Client.updateOne(
        { id },
        { $set: {
          businessName, normalizedName, contactName, email, normalizedEmail, phone, normalizedPhone,
          location, address, businessType, clientType, contactDesignation, website, notes, ownerUserId, status,
          latitude, longitude, geofenceRadiusMeters,
          coordinatesSetAt: coordinatesChanged ? new Date() : existing.coordinatesSetAt,
          coordinatesSetBy: coordinatesChanged ? actor.id : existing.coordinatesSetBy,
        } },
        { session, runValidators: true },
      );
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id, action: "CLIENT_UPDATED",
        entityType: "client", entityId: id, detail: `Updated client profile ${businessName}`,
      }], { session });
    });
    return Response.json({ ok: true, client: { id, businessName, contactName, contactDesignation, email, phone, location, address, businessType, clientType, website, notes, ownerUserId, status } });
  } catch (error) {
    if (isDuplicateKey(error)) return Response.json({ error: "A client with the same normalized name, email, or phone already exists." }, { status: 409 });
    return apiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CLIENTS_ARCHIVE);
    const scopedIds = await scopedEmployeeIds(actor);
    const id = new URL(request.url).searchParams.get("id")?.trim();
    if (!id) return Response.json({ error: "Client ID is required." }, { status: 400 });
    const existing = await Client.findOne({ id }).lean();
    if (!existing) return Response.json({ error: "Client not found." }, { status: 404 });
    const selfScope = actor.dataScope === "SELF";
    const teamScope = actor.dataScope === "TEAM";
    if (selfScope && existing.ownerUserId !== actor.id) {
      return Response.json({ error: "You can archive only your assigned clients." }, { status: 403 });
    }
    if (teamScope && !scopedIds.includes(existing.ownerUserId)) {
      return Response.json({ error: "This client is outside your assigned team." }, { status: 403 });
    }
    await withTransaction(async (session) => {
      await Client.updateOne({ id }, { $set: { status: "INACTIVE" } }, { session });
      await CatalogIssuance.updateMany({ clientId: id, status: "ACTIVE" }, { $set: { status: "REVOKED" } }, { session });
      await CatalogAllocation.deleteOne({ clientId: id });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id, action: "CLIENT_ARCHIVED",
        entityType: "client", entityId: id,
        detail: `Archived ${existing.businessName}. Visit and catalog history were preserved; the active catalog allocation was released.`,
      }], { session });
    });
    return Response.json({ ok: true, archived: true, status: "INACTIVE" });
  } catch (error) {
    return apiError(error);
  }
}

function optionalText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}


function isDuplicateKey(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const databaseError = error as { code?: number | string; errno?: number };
  return databaseError.code === 11000 || databaseError.code === "ER_DUP_ENTRY" || databaseError.errno === 1062;
}


const ALLOWED_CLIENT_TYPES = new Set(["Potential", "Non Potential"]);
function normalizeClientType(value: unknown): string {
  return typeof value === "string" && value.trim().toLowerCase().replace(/[ _-]+/g, "-") === "non-potential" ? "Non Potential" : "Potential";
}
