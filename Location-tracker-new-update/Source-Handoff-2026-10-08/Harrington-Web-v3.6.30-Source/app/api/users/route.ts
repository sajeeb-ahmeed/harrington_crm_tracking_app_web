import { withTransaction } from "@/db/mysql";
import { ActivityLog, AttendanceSession, Client, Credential, Department, PermissionDefinition, RefreshToken, RoleDefinition, TrackingSession, User, Visit } from "@/db/models";
import { getActor, hasPermission, requirePermission } from "@/lib/auth";
import { PERMISSIONS, normalizeRole, scopedEmployeeIds } from "@/lib/permissions";
import { requiredText } from "@/lib/api";
import { hashLocalPassword } from "@/lib/local-auth";
import { normalizeEmail, normalizePhone, normalizeLabel, escapeRegex } from "@/lib/normalize";
import { clampPagination, jsonError, paginationMeta, paginationRequest, sortDirection } from "@/lib/request";
import { displayName, displayText, documentIdText } from "@/lib/display";
import { businessBoundary, businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.USERS_VIEW);
    const url = new URL(request.url);
    const scopedIds = await scopedEmployeeIds(actor);
    const filter: Record<string, unknown> = actor.dataScope === "ORGANIZATION" ? {} : { id: { $in: scopedIds } };
    const clauses: Record<string, unknown>[] = [];
    const search = url.searchParams.get("search")?.trim();
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      clauses.push({ $or: [{ name: regex }, { email: regex }, { phone: regex }, { employeeId: regex }, { designation: regex }, { department: regex }] });
    }
    const location = url.searchParams.get("location")?.trim();
    if (location) filter.location = new RegExp(escapeRegex(location), "i");
    const role = url.searchParams.get("role")?.trim();
    if (role && role !== "ALL") clauses.push({ $or: [{ role }, { roleKey: role }] });
    const status = url.searchParams.get("status")?.trim();
    if (status && status !== "ALL") filter.status = status;
    const from = url.searchParams.get("from")?.trim();
    const to = url.searchParams.get("to")?.trim();
    const businessTimeZone = await configuredBusinessTimeZone();
    if (from || to) {
      const createdAt: Record<string, Date> = {};
      if (from) createdAt.$gte = businessBoundary(from, false, businessTimeZone);
      if (to) createdAt.$lte = businessBoundary(to, true, businessTimeZone);
      filter.createdAt = createdAt;
    }
    if (clauses.length) filter.$and = clauses;

    const pagination = paginationRequest(url, 20, 100);
    const sortKeyMap: Record<string, string> = { name: "name", employeeId: "employeeId", email: "email", role: "roleKey", status: "status", createdAt: "createdAt", lastActiveAt: "lastActiveAt" };
    const requestedSort = url.searchParams.get("sortBy") || "";
    const sortKey = sortKeyMap[requestedSort];
    const total = await User.countDocuments(filter);
    const boundedPagination = clampPagination(pagination, total);
    const userQuery = User.find(filter).sort(sortKey ? { [sortKey]: sortDirection(url.searchParams.get("sortDir")), id: 1 } : { status: 1, name: 1, id: 1 }).skip(boundedPagination.skip).limit(boundedPagination.limit);
    const users = await userQuery.lean();
    const businessToday = businessDateInZone(new Date(), businessTimeZone);
    const monthStartText = `${businessToday.slice(0, 7)}-01`;
    const userIds = users.map((user) => user.id);
    const [clientCounts, visitCounts] = await Promise.all([
      Client.aggregate<{ _id: string; count: number }>([
        { $match: { ownerUserId: { $in: userIds }, status: "ACTIVE" } },
        { $group: { _id: "$ownerUserId", count: { $sum: 1 } } },
      ]),
      Visit.aggregate<{ _id: string; count: number }>([
        { $match: { userId: { $in: userIds }, visitDate: { $gte: monthStartText }, status: { $ne: "CANCELLED" } } },
        { $group: { _id: "$userId", count: { $sum: 1 } } },
      ]),
    ]);
    const clientsByUser = new Map(clientCounts.map((row) => [row._id, row.count]));
    const visitsByUser = new Map(visitCounts.map((row) => [row._id, row.count]));
    const rows = users.map((user) => {
      const legacy = user as typeof user & { _id?: unknown };
      const id = displayText(user.id, documentIdText(legacy._id));
      const employeeId = displayText(user.employeeId, id ? `LEGACY-${id.slice(-8).toUpperCase()}` : "ID-UNAVAILABLE");
      const email = displayText(user.email, "");
      const name = displayName(user.name, employeeId || email);
      return {
        id,
        employeeId,
        name,
        email,
        phone: displayText(user.phone, ""),
        location: displayText(user.location, ""),
        territory: displayText(user.territory, ""),
        manager: user.manager ?? null,
        managerUserId: user.managerUserId ?? null,
        designation: displayText(user.designation, ""),
        department: displayText(user.department, ""),
        departmentId: user.departmentId ?? null,
        about: displayText(user.about, ""),
        bio: displayText(user.bio, ""),
        role: normalizeRole(user.roleKey || user.role),
        storedRole: user.role,
        roleKey: user.roleKey || user.role,
        status: displayText(user.status, "INACTIVE"),
        photoKey: user.photoKey ?? null,
        lastActiveAt: user.lastActiveAt?.toISOString() ?? null,
        createdAt: user.createdAt instanceof Date ? user.createdAt.toISOString() : new Date(0).toISOString(),
        clients: clientsByUser.get(user.id) ?? 0,
        visitsMonth: visitsByUser.get(user.id) ?? 0,
      };
    });
    const [roles, departments] = await Promise.all([
      hasPermission(actor, PERMISSIONS.ROLES_VIEW) ? RoleDefinition.find({ active: true }).sort({ name: 1 }).lean() : [],
      hasPermission(actor, PERMISSIONS.DEPARTMENTS_VIEW) ? Department.find({ status: "ACTIVE" }).sort({ name: 1 }).lean() : [],
    ]);
    return Response.json({ users: rows, roles, departments, pagination: paginationMeta(boundedPagination, total) });
  } catch (error) {
    return jsonError(error, "Could not load employees.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.USERS_CREATE);
    const body = (await request.json()) as Record<string, unknown>;
    const name = requiredText(body.name, "Full name");
    const employeeId = requiredText(body.employeeId, "Employee ID").toUpperCase();
    const email = normalizeEmail(requiredText(body.email, "Email"));
    const phone = normalizePhone(requiredText(body.phone, "Phone"));
    const location = normalizeLabel(requiredText(body.location, "Location"));
    const territory = normalizeLabel(requiredText(body.territory, "Territory"));
    const manager = typeof body.manager === "string" ? body.manager.trim() : "";
    const managerUserId = typeof body.managerUserId === "string" && body.managerUserId ? body.managerUserId : null;
    const departmentId = typeof body.departmentId === "string" && body.departmentId ? body.departmentId : null;
    const password = requiredText(body.password, "Temporary password");
    const requestedRoleKey = String(body.roleKey || body.role || "SALES_USER").trim().toUpperCase();
    const roleDefinition = await RoleDefinition.findOne({ key: requestedRoleKey, active: true }).lean();
    if (!roleDefinition) return Response.json({ error: "Selected role is unavailable." }, { status: 400 });
    if (!hasPermission(actor, PERMISSIONS.ROLES_MANAGE) && !["SALES_USER", "USER"].includes(requestedRoleKey)) {
      return Response.json({ error: "Only Super Admin can assign privileged or custom roles." }, { status: 403 });
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) return Response.json({ error: "Enter a valid work email." }, { status: 400 });
    if (phone.length < 11) return Response.json({ error: "Enter a valid phone number." }, { status: 400 });
    if (await activeUserWithPhone(phone)) return duplicatePhoneResponse();
    if (!strongPassword(password)) return Response.json({ error: "Temporary password must contain at least 12 characters with uppercase, lowercase, and a number." }, { status: 400 });
    if (managerUserId && !(await User.exists({ id: managerUserId, status: "ACTIVE" }))) return Response.json({ error: "Selected manager is unavailable." }, { status: 400 });
    if (departmentId && !(await Department.exists({ id: departmentId, status: "ACTIVE" }))) return Response.json({ error: "Selected department is unavailable." }, { status: 400 });

    const storedRole = builtInStoredRole(requestedRoleKey);
    const id = crypto.randomUUID();
    const credential = await hashLocalPassword(password);
    await withTransaction(async (session) => {
      await User.create([{
        id, employeeId, name, email, phone, normalizedPhone: phone, location, territory, manager: manager || null,
        managerUserId, designation: typeof body.designation === "string" ? normalizeLabel(body.designation).slice(0, 120) : "",
        department: typeof body.department === "string" ? normalizeLabel(body.department).slice(0, 120) : "",
        departmentId, bio: typeof body.bio === "string" ? body.bio.trim().slice(0, 500) : "",
        role: storedRole, roleKey: requestedRoleKey, permissionAllow: [], permissionDeny: [], status: "ACTIVE", lastActiveAt: null,
      }], { session });
      await Credential.create([{ userId: id, email, passwordHash: credential.hash, passwordSalt: credential.salt }], { session });
      await ActivityLog.create([{
        id: crypto.randomUUID(), actorUserId: actor.id, action: "USER_CREATED", entityType: "USER", entityId: id,
        detail: `Added ${name} as ${roleDefinition.name}.`,
      }], { session });
    });
    return Response.json({ user: { id, employeeId, name, email, phone, location, territory, manager: manager || null, managerUserId, role: normalizeRole(requestedRoleKey), roleKey: requestedRoleKey, status: "ACTIVE" } }, { status: 201 });
  } catch (error) {
    if (isDuplicateKey(error)) return Response.json({ error: "Employee ID, email, or personal mobile number already exists." }, { status: 409 });
    return jsonError(error, "Could not create employee.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.USERS_UPDATE);
    const body = (await request.json()) as Record<string, unknown>;
    const id = requiredText(body.id, "User ID");
    const target = await User.findOne({ id }).lean();
    if (!target) return Response.json({ error: "User not found." }, { status: 404 });
    if (!canManageTarget(actor, target)) return Response.json({ error: "Employee is outside your authorized management scope." }, { status: 403 });

    if (typeof body.password === "string" && body.password) {
      if (!strongPassword(body.password)) return Response.json({ error: "Password must contain at least 12 characters with uppercase, lowercase, and a number." }, { status: 400 });
      const credential = await hashLocalPassword(body.password);
      const invalidatedAt = new Date();
      await withTransaction(async (session) => {
        await Credential.updateOne(
          { userId: id },
          { $set: { email: target.email, passwordHash: credential.hash, passwordSalt: credential.salt, failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null, passwordChangedAt: invalidatedAt } },
          { upsert: true, session },
        );
        await User.updateOne({ id }, { $set: { sessionInvalidBefore: invalidatedAt }, $inc: { sessionVersion: 1 } }, { session });
        await RefreshToken.updateMany({ userId: id, revokedAt: null }, { $set: { revokedAt: invalidatedAt } }, { session });
        await ActivityLog.create([{ id: crypto.randomUUID(), actorUserId: actor.id, action: "PASSWORD_RESET", entityType: "USER", entityId: id, detail: `Password reset for ${target.name}; active refresh sessions were revoked.` }], { session });
      });
      return Response.json({ ok: true, passwordReset: true });
    }

    const update: Record<string, unknown> = {};
    if (typeof body.status === "string") {
      const status = body.status === "INACTIVE" ? "INACTIVE" : body.status === "PENDING" ? "PENDING" : "ACTIVE";
      if (id === actor.id && status === "INACTIVE") return Response.json({ error: "You cannot deactivate your own account." }, { status: 400 });
      update.status = status;
    }
    if (typeof body.name === "string") update.name = requiredText(body.name, "Full name");
    if (typeof body.employeeId === "string") update.employeeId = requiredText(body.employeeId, "Employee ID").toUpperCase();
    if (typeof body.email === "string") {
      const email = normalizeEmail(requiredText(body.email, "Email"));
      if (!/^\S+@\S+\.\S+$/.test(email)) return Response.json({ error: "Enter a valid work email." }, { status: 400 });
      update.email = email;
    }
    if (typeof body.phone === "string") {
      const phone = normalizePhone(requiredText(body.phone, "Phone"));
      if (phone.length < 11) return Response.json({ error: "Enter a valid phone number." }, { status: 400 });
      if (await activeUserWithPhone(phone, id)) return duplicatePhoneResponse();
      update.phone = phone;
      update.normalizedPhone = phone;
    }
    if (typeof body.location === "string") update.location = normalizeLabel(requiredText(body.location, "Location"));
    if (typeof body.territory === "string") update.territory = normalizeLabel(requiredText(body.territory, "Territory"));
    if (typeof body.manager === "string") update.manager = body.manager.trim() || null;
    if (body.managerUserId === null || body.managerUserId === "") update.managerUserId = null;
    else if (typeof body.managerUserId === "string") {
      if (body.managerUserId === id) return Response.json({ error: "An employee cannot be assigned as their own manager." }, { status: 400 });
      if (!(await User.exists({ id: body.managerUserId, status: "ACTIVE" }))) return Response.json({ error: "Selected manager is unavailable." }, { status: 400 });
      if (await createsManagerCycle(id, body.managerUserId)) return Response.json({ error: "This manager assignment would create a reporting cycle." }, { status: 409 });
      update.managerUserId = body.managerUserId;
    }
    if (typeof body.designation === "string") update.designation = normalizeLabel(body.designation).slice(0, 120);
    if (typeof body.department === "string") update.department = normalizeLabel(body.department).slice(0, 120);
    if (body.departmentId === null || body.departmentId === "") update.departmentId = null;
    else if (typeof body.departmentId === "string") {
      if (!(await Department.exists({ id: body.departmentId, status: "ACTIVE" }))) return Response.json({ error: "Selected department is unavailable." }, { status: 400 });
      update.departmentId = body.departmentId;
    }
    if (typeof body.bio === "string") update.bio = body.bio.trim().slice(0, 500);
    if (typeof body.role === "string" || typeof body.roleKey === "string") {
      requirePermission(actor, PERMISSIONS.ROLES_MANAGE);
      if (id === actor.id) return Response.json({ error: "You cannot change your own role." }, { status: 400 });
      const roleKey = String(body.roleKey || body.role).trim().toUpperCase();
      if (!(await RoleDefinition.exists({ key: roleKey, active: true }))) return Response.json({ error: "Selected role is unavailable." }, { status: 400 });
      update.role = builtInStoredRole(roleKey);
      update.roleKey = roleKey;
    }
    if (Array.isArray(body.permissionAllow) || Array.isArray(body.permissionDeny)) {
      requirePermission(actor, PERMISSIONS.ROLES_MANAGE);
      const allow = Array.isArray(body.permissionAllow) ? [...new Set(body.permissionAllow.map((item) => String(item).toLowerCase()))] : null;
      const deny = Array.isArray(body.permissionDeny) ? [...new Set(body.permissionDeny.map((item) => String(item).toLowerCase()))] : null;
      const supplied = [...new Set([...(allow || []), ...(deny || [])])];
      const validCount = supplied.length ? await PermissionDefinition.countDocuments({ key: { $in: supplied } }) : 0;
      if (validCount !== supplied.length) return Response.json({ error: "One or more permission overrides are invalid." }, { status: 400 });
      if (allow) update.permissionAllow = allow;
      if (deny) update.permissionDeny = deny;
    }
    if (!Object.keys(update).length) return Response.json({ error: "No valid changes were supplied." }, { status: 400 });
    const securitySensitive = typeof update.email === "string" || update.status !== undefined || Boolean(update.roleKey) || update.permissionAllow !== undefined || update.permissionDeny !== undefined;
    const invalidatedAt = securitySensitive ? new Date() : null;
    if (invalidatedAt) update.sessionInvalidBefore = invalidatedAt;

    await withTransaction(async (session) => {
      const userUpdate = invalidatedAt ? { $set: update, $inc: { sessionVersion: 1 } } : { $set: update };
      const result = await User.updateOne({ id }, userUpdate, { session, runValidators: true });
      if (result.matchedCount !== 1) throw new Error("User could not be updated.");
      if (typeof update.email === "string") await Credential.updateOne({ userId: id }, { $set: { email: update.email } }, { session });
      if (invalidatedAt) {
        await RefreshToken.updateMany({ userId: id, revokedAt: null }, { $set: { revokedAt: invalidatedAt } }, { session });
      }
      // A deactivated employee can no longer check out; close their open work
      // session now so reports do not show them working until day end.
      if (update.status === "INACTIVE") {
        const closedAt = new Date();
        const open = await AttendanceSession.findOne({ employeeId: id, status: "OPEN" }).session(session).lean();
        if (open) {
          await AttendanceSession.updateOne(
            { id: open.id, status: "OPEN" },
            { $set: {
              status: "CLOSED",
              closureType: "AUTO_CLOSED",
              checkOutTime: closedAt,
              checkOutLocation: null,
              workingDurationMinutes: Math.max(0, Math.round((closedAt.getTime() - new Date(open.checkInTime).getTime()) / 60_000)),
              notes: [open.notes, "Closed automatically because the account was deactivated."].filter(Boolean).join("\n"),
            } },
            { session },
          );
          if (open.trackingSessionId) {
            await TrackingSession.updateOne({ id: open.trackingSessionId, status: "ACTIVE" }, { $set: { status: "STOPPED", stoppedAt: closedAt } }, { session });
          }
        }
      }
      await ActivityLog.create([{ id: crypto.randomUUID(), actorUserId: actor.id, action: "USER_UPDATED", entityType: "USER", entityId: id, detail: `Updated ${target.name}: ${Object.keys(update).join(", ")}.` }], { session });
    });
    const updated = await User.findOne({ id }).lean();
    return Response.json({ ok: true, user: updated });
  } catch (error) {
    if (isDuplicateKey(error)) return Response.json({ error: "Employee ID, email, or personal mobile number already exists." }, { status: 409 });
    return jsonError(error, "Could not update employee.");
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.USERS_DELETE);
    const url = new URL(request.url);
    const id = url.searchParams.get("id")?.trim();
    if (!id) return Response.json({ error: "User ID is required." }, { status: 400 });
    if (id === actor.id) return Response.json({ error: "You cannot archive your own account." }, { status: 400 });
    const target = await User.findOne({ id }).lean();
    if (!target) return Response.json({ error: "User not found." }, { status: 404 });
    if (!canManageTarget(actor, target) || normalizeRole(target.roleKey || target.role) === "SUPER_ADMIN") return Response.json({ error: "This employee account cannot be archived by your role." }, { status: 403 });
    await withTransaction(async (session) => {
      const invalidatedAt = new Date();
      await User.updateOne({ id }, { $set: { status: "INACTIVE", sessionInvalidBefore: invalidatedAt }, $inc: { sessionVersion: 1 } }, { session });
      await RefreshToken.updateMany({ userId: id, revokedAt: null }, { $set: { revokedAt: invalidatedAt } }, { session });
      await ActivityLog.create([{ id: crypto.randomUUID(), actorUserId: actor.id, action: "USER_ARCHIVED", entityType: "USER", entityId: id, detail: `Archived ${target.name}. Historical records were preserved and active refresh sessions were revoked.` }], { session });
    });
    return Response.json({ ok: true, status: "INACTIVE", archived: true });
  } catch (error) {
    return jsonError(error, "Could not archive employee.");
  }
}

function canManageTarget(actor: Awaited<ReturnType<typeof getActor>>, target: { id: string; role: string; roleKey?: string | null; managerUserId?: string | null }): boolean {
  const targetRole = normalizeRole(target.roleKey || target.role);
  if (actor.role === "SUPER_ADMIN") return true;
  if (actor.dataScope === "ORGANIZATION") return !["SUPER_ADMIN", "ADMIN"].includes(targetRole);
  if (actor.dataScope === "TEAM") return target.managerUserId === actor.id;
  return actor.id === target.id;
}
type StoredRole = "SUPER_ADMIN" | "ADMIN" | "USER" | "SALES_USER" | "HR" | "SALES_MANAGER" | "ACCOUNTS";
function builtInStoredRole(roleKey: string): StoredRole {
  return ["SUPER_ADMIN", "ADMIN", "USER", "SALES_USER", "HR", "SALES_MANAGER", "ACCOUNTS"].includes(roleKey)
    ? roleKey as StoredRole
    : "SALES_USER";
}
async function createsManagerCycle(targetUserId: string, proposedManagerId: string): Promise<boolean> {
  let currentId: string | null = proposedManagerId;
  const visited = new Set<string>();
  for (let depth = 0; currentId && depth < 100; depth += 1) {
    if (currentId === targetUserId) return true;
    if (visited.has(currentId)) return true;
    visited.add(currentId);
    const manager: { managerUserId?: string | null } | null = await User.findOne({ id: currentId })
      .select("managerUserId")
      .lean<{ managerUserId?: string | null }>();
    currentId = manager?.managerUserId ?? null;
  }
  return Boolean(currentId);
}
function strongPassword(value: string): boolean { return value.length >= 12 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value); }
async function activeUserWithPhone(normalizedPhone: string, excludeId?: string): Promise<boolean> {
  const users = await User.find({ status: { $ne: "INACTIVE" } })
    .select("id phone normalizedPhone")
    .lean<Array<{ id: string; phone: string; normalizedPhone?: string }>>();
  return users.some((user) =>
    user.id !== excludeId
    && normalizePhone(user.normalizedPhone || user.phone || "") === normalizedPhone
  );
}
function duplicatePhoneResponse(): Response {
  return Response.json({
    error: "This personal mobile number is already assigned to another active employee.",
    field: "phone",
    code: "DUPLICATE_PERSONAL_PHONE",
  }, { status: 409 });
}
function isDuplicateKey(error: unknown): boolean { if (typeof error !== "object" || error === null) return false;
  const databaseError = error as { code?: number | string; errno?: number };
  return databaseError.code === 11000 || databaseError.code === "ER_DUP_ENTRY" || databaseError.errno === 1062; }
