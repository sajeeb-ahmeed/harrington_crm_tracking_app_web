import { ensureDatabase } from "@/db/runtime";
import { User } from "@/db/models";
import { LOCAL_SESSION_COOKIE, readCookie, verifyLocalSession } from "@/lib/local-auth";
import { ACCESS_COOKIE, verifyAccessToken } from "@/lib/tokens";
import { bearerToken } from "@/lib/request";
import { normalizeRole, resolveDataScope, resolvePermissions, type NormalizedAppRole } from "@/lib/permissions";
import { config } from "@/lib/env";

export type AppRole = NormalizedAppRole;

export type Actor = {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  location: string;
  territory: string;
  designation: string;
  department: string;
  about: string;
  bio: string;
  role: AppRole;
  storedRole: string;
  roleKey: string;
  managerUserId: string | null;
  departmentId: string | null;
  permissions: string[];
  dataScope: "SELF" | "TEAM" | "ORGANIZATION";
  status: string;
  photoKey: string | null;
  isLocal: boolean;
};

export class AccessError extends Error {
  constructor(message: string, public status = 403) {
    super(message);
  }
}

export async function getActor(request: Request): Promise<Actor> {
  const token = bearerToken(request) || readCookie(request, ACCESS_COOKIE);
  const claims = await verifyAccessToken(token);
  const legacyEmail = claims || !config.legacySessionCompat ? null : await verifyLocalSession(readCookie(request, LOCAL_SESSION_COOKIE));
  if (!claims && !legacyEmail) {
    throw new AccessError("Sign in with your Harrington account to continue.", 401);
  }

  // Only connect to MySQL after authentication material is present. This keeps
  // public/unauthenticated route checks deterministic and allows the login
  // screen to render even when the database is temporarily unavailable.
  await ensureDatabase();

  const user = claims
    ? await User.findOne({ id: claims.sub }).lean()
    : await User.findOne({ email: String(legacyEmail).toLowerCase() }).lean();
  if (!user) {
    throw new AccessError("Your Harrington account has not been provisioned.", 403);
  }
  const currentSessionVersion = user.sessionVersion ?? 0;
  if ((claims && claims.sessionVersion !== currentSessionVersion) || (!claims && user.sessionInvalidBefore)) {
    throw new AccessError("Your session is no longer valid. Sign in again.", 401);
  }
  if (user.status === "PENDING") {
    throw new AccessError("Your account registration is awaiting authorized approval.", 403);
  }
  if (user.status !== "ACTIVE") {
    throw new AccessError("This Harrington account is inactive.", 403);
  }

  const now = new Date();
  if (!user.lastActiveAt || now.getTime() - new Date(user.lastActiveAt).getTime() >= 60_000) {
    await User.updateOne(
      { id: user.id, $or: [{ lastActiveAt: null }, { lastActiveAt: { $lt: new Date(now.getTime() - 60_000) } }] },
      { $set: { lastActiveAt: now } },
    );
  }
  const role = normalizeRole(user.roleKey || user.role);
  const [permissions, dataScope] = await Promise.all([
    resolvePermissions({
      id: user.id,
      role: user.role,
      roleKey: user.roleKey,
      permissionAllow: user.permissionAllow,
      permissionDeny: user.permissionDeny,
    }),
    resolveDataScope({ role: user.role, roleKey: user.roleKey }),
  ]);

  return {
    id: user.id,
    employeeId: user.employeeId,
    name: user.name,
    email: user.email,
    phone: user.phone,
    location: user.location,
    territory: user.territory,
    designation: user.designation ?? "",
    department: user.department ?? "",
    about: user.about ?? "",
    bio: user.bio ?? "",
    role,
    storedRole: user.role,
    roleKey: (user.roleKey || user.role).toUpperCase(),
    managerUserId: user.managerUserId ?? null,
    departmentId: user.departmentId ?? null,
    permissions,
    dataScope,
    status: user.status,
    photoKey: user.photoKey ?? null,
    isLocal: true,
  };
}

export function requireRole(actor: Actor, roles: AppRole[]) {
  if (!roles.includes(actor.role)) {
    throw new AccessError("You do not have permission to perform this action.", 403);
  }
}

export function requirePermission(actor: Actor, permission: string): void {
  if (!actor.permissions.includes(permission.toLowerCase())) {
    throw new AccessError("You do not have permission to perform this action.", 403);
  }
}

export function hasPermission(actor: Pick<Actor, "permissions">, permission: string): boolean {
  return actor.permissions.includes(permission.toLowerCase());
}
