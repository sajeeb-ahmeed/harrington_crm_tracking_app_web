import type { AppRole } from "@/db/models";
import { PermissionDefinition, RoleDefinition, User } from "@/db/models";

export const PERMISSIONS = {
  USERS_VIEW: "users.view",
  USERS_CREATE: "users.create",
  USERS_UPDATE: "users.update",
  USERS_DELETE: "users.delete",
  ROLES_VIEW: "roles.view",
  ROLES_MANAGE: "roles.manage",
  DEPARTMENTS_VIEW: "departments.view",
  DEPARTMENTS_MANAGE: "departments.manage",
  ATTENDANCE_VIEW: "attendance.view",
  ATTENDANCE_CHECKIN: "attendance.checkin",
  ATTENDANCE_CHECKOUT: "attendance.checkout",
  ATTENDANCE_MANAGE: "attendance.manage",
  LOCATION_VIEW: "location.view",
  LOCATION_LIVE: "location.live",
  LOCATION_HISTORY: "location.history",
  CHAT_VIEW: "chat.view",
  CHAT_SEND: "chat.send",
  CHAT_LOCATION_VIEW: "chat.location.view",
  CHAT_GROUP_CREATE: "chat.group.create",
  CHAT_GROUP_MANAGE: "chat.group.manage",
  TASKS_VIEW: "tasks.view",
  TASKS_CREATE: "tasks.create",
  TASKS_ASSIGN: "tasks.assign",
  TASKS_UPDATE: "tasks.update",
  REPORTS_VIEW: "reports.view",
  REPORTS_EXPORT: "reports.export",
  SETTINGS_MANAGE: "settings.manage",
  AUDIT_LOGS_VIEW: "audit_logs.view",
  CLIENTS_VIEW: "clients.view",
  CLIENTS_CREATE: "clients.create",
  CLIENTS_UPDATE: "clients.update",
  CLIENTS_ARCHIVE: "clients.archive",
  VISITS_VIEW: "visits.view",
  VISITS_CREATE: "visits.create",
  VISITS_UPDATE: "visits.update",
  VISITS_CANCEL: "visits.cancel",
  FOLLOWUPS_VIEW: "followups.view",
  FOLLOWUPS_CREATE: "followups.create",
  FOLLOWUPS_UPDATE: "followups.update",
  FOLLOWUPS_CANCEL: "followups.cancel",
  CATALOGS_VIEW: "catalogs.view",
  CATALOGS_MANAGE: "catalogs.manage",
  NOTIFICATIONS_VIEW: "notifications.view",
  NOTIFICATIONS_MANAGE: "notifications.manage",
  HR_VIEW: "hr.view",
  HR_MANAGE: "hr.manage",
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
export type NormalizedAppRole = Exclude<AppRole, "USER">;

export const PERMISSION_DEFINITIONS: { key: PermissionKey; name: string; description: string; category: string }[] = [
  [PERMISSIONS.USERS_VIEW, "View employees", "View employee profiles within the authorized scope.", "People"],
  [PERMISSIONS.USERS_CREATE, "Create employees", "Create employee accounts and credentials.", "People"],
  [PERMISSIONS.USERS_UPDATE, "Update employees", "Update employee profiles, status, and assignment.", "People"],
  [PERMISSIONS.USERS_DELETE, "Archive employees", "Archive non-protected employee accounts.", "People"],
  [PERMISSIONS.ROLES_VIEW, "View roles", "View role and permission definitions.", "Administration"],
  [PERMISSIONS.ROLES_MANAGE, "Manage roles", "Create and update role-permission assignments.", "Administration"],
  [PERMISSIONS.DEPARTMENTS_VIEW, "View departments", "View department structure.", "Administration"],
  [PERMISSIONS.DEPARTMENTS_MANAGE, "Manage departments", "Create and update departments.", "Administration"],
  [PERMISSIONS.ATTENDANCE_VIEW, "View attendance", "View authorized attendance sessions.", "Attendance"],
  [PERMISSIONS.ATTENDANCE_CHECKIN, "Check in", "Start an attendance session with a GPS snapshot.", "Attendance"],
  [PERMISSIONS.ATTENDANCE_CHECKOUT, "Check out", "Close an attendance session with a GPS snapshot.", "Attendance"],
  [PERMISSIONS.ATTENDANCE_MANAGE, "Manage attendance", "Correct and manage authorized attendance records.", "Attendance"],
  [PERMISSIONS.LOCATION_VIEW, "View location", "View authorized last-known employee locations.", "Location"],
  [PERMISSIONS.LOCATION_LIVE, "Live location", "Send or monitor authorized live tracking updates.", "Location"],
  [PERMISSIONS.LOCATION_HISTORY, "Location history", "View authorized historical location points.", "Location"],
  [PERMISSIONS.CHAT_VIEW, "View chat", "View authorized direct and group conversations.", "Communication"],
  [PERMISSIONS.CHAT_SEND, "Send chat", "Send messages and optional GPS snapshots.", "Communication"],
  [PERMISSIONS.CHAT_LOCATION_VIEW, "View chat location context", "View message-time work-location snapshots inside authorized conversations.", "Communication"],
  [PERMISSIONS.CHAT_GROUP_CREATE, "Create groups", "Create authorized group conversations.", "Communication"],
  [PERMISSIONS.CHAT_GROUP_MANAGE, "Manage groups", "Manage members and settings of authorized groups.", "Communication"],
  [PERMISSIONS.TASKS_VIEW, "View tasks", "View tasks within the authorized scope.", "Tasks"],
  [PERMISSIONS.TASKS_CREATE, "Create tasks", "Create operational tasks.", "Tasks"],
  [PERMISSIONS.TASKS_ASSIGN, "Assign tasks", "Assign tasks to authorized employees.", "Tasks"],
  [PERMISSIONS.TASKS_UPDATE, "Update tasks", "Update status and progress of authorized tasks.", "Tasks"],
  [PERMISSIONS.REPORTS_VIEW, "View reports", "View operational reports.", "Reporting"],
  [PERMISSIONS.REPORTS_EXPORT, "Export reports", "Export authorized reports.", "Reporting"],
  [PERMISSIONS.SETTINGS_MANAGE, "Manage settings", "Manage system-wide configuration.", "Administration"],
  [PERMISSIONS.AUDIT_LOGS_VIEW, "View audit logs", "View sensitive operational and security audit activity.", "Security"],
  [PERMISSIONS.CLIENTS_VIEW, "View clients", "View authorized client records.", "Field Operations"],
  [PERMISSIONS.CLIENTS_CREATE, "Create clients", "Create canonical client records.", "Field Operations"],
  [PERMISSIONS.CLIENTS_UPDATE, "Update clients", "Update authorized client records.", "Field Operations"],
  [PERMISSIONS.CLIENTS_ARCHIVE, "Archive clients", "Archive authorized client records.", "Field Operations"],
  [PERMISSIONS.VISITS_VIEW, "View visits", "View authorized client visits.", "Field Operations"],
  [PERMISSIONS.VISITS_CREATE, "Create visits", "Create client visit records.", "Field Operations"],
  [PERMISSIONS.VISITS_UPDATE, "Update visits", "Update authorized client visit records.", "Field Operations"],
  [PERMISSIONS.VISITS_CANCEL, "Cancel visits", "Cancel authorized visit records while preserving history.", "Field Operations"],
  [PERMISSIONS.FOLLOWUPS_VIEW, "View follow-ups", "View authorized follow-up actions.", "Field Operations"],
  [PERMISSIONS.FOLLOWUPS_CREATE, "Create follow-ups", "Create follow-up actions.", "Field Operations"],
  [PERMISSIONS.FOLLOWUPS_UPDATE, "Update follow-ups", "Update authorized follow-up actions.", "Field Operations"],
  [PERMISSIONS.FOLLOWUPS_CANCEL, "Cancel follow-ups", "Cancel authorized follow-up actions.", "Field Operations"],
  [PERMISSIONS.CATALOGS_VIEW, "View catalogs", "View catalog presentation and distribution history.", "Catalog"],
  [PERMISSIONS.CATALOGS_MANAGE, "Manage catalogs", "Review and manage catalog allocation exceptions.", "Catalog"],
  [PERMISSIONS.NOTIFICATIONS_VIEW, "View notifications", "View personal operational notifications.", "Communication"],
  [PERMISSIONS.NOTIFICATIONS_MANAGE, "Manage notifications", "Create or administer operational notifications.", "Communication"],
  [PERMISSIONS.HR_VIEW, "View HR records", "View authorized leave and HR activity.", "Human Resources"],
  [PERMISSIONS.HR_MANAGE, "Manage HR records", "Review leave and publish announcements.", "Human Resources"],
].map(([key, name, description, category]) => ({ key: key as PermissionKey, name, description, category }));

const ALL = Object.values(PERMISSIONS);
const FIELD_SELF: PermissionKey[] = [
  PERMISSIONS.ATTENDANCE_VIEW,
  PERMISSIONS.ATTENDANCE_CHECKIN,
  PERMISSIONS.ATTENDANCE_CHECKOUT,
  PERMISSIONS.CHAT_VIEW,
  PERMISSIONS.CHAT_SEND,
  PERMISSIONS.TASKS_VIEW,
  PERMISSIONS.TASKS_UPDATE,
  PERMISSIONS.CLIENTS_VIEW,
  PERMISSIONS.CLIENTS_CREATE,
  PERMISSIONS.CLIENTS_UPDATE,
  PERMISSIONS.VISITS_VIEW,
  PERMISSIONS.VISITS_CREATE,
  PERMISSIONS.VISITS_UPDATE,
  PERMISSIONS.VISITS_CANCEL,
  PERMISSIONS.FOLLOWUPS_VIEW,
  PERMISSIONS.FOLLOWUPS_CREATE,
  PERMISSIONS.FOLLOWUPS_UPDATE,
  PERMISSIONS.FOLLOWUPS_CANCEL,
  PERMISSIONS.CATALOGS_VIEW,
  PERMISSIONS.NOTIFICATIONS_VIEW,
];

const ADMIN_RESTRICTED_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.ROLES_MANAGE,
  PERMISSIONS.SETTINGS_MANAGE,
  PERMISSIONS.CHAT_LOCATION_VIEW,
];

export const DEFAULT_ROLES: Record<string, { name: string; description: string; permissions: PermissionKey[]; dataScope: "SELF" | "TEAM" | "ORGANIZATION"; isSystem: boolean }> = {
  SUPER_ADMIN: {
    name: "Super Admin",
    description: "Full authorized access across the Harrington CRM.",
    permissions: ALL,
    dataScope: "ORGANIZATION",
    isSystem: true,
  },
  ADMIN: {
    name: "Admin",
    description: "Organization-wide daily operational administration without role-policy ownership.",
    permissions: ALL.filter((permission) => !ADMIN_RESTRICTED_PERMISSIONS.includes(permission)),
    dataScope: "ORGANIZATION",
    isSystem: true,
  },
  HR: {
    name: "HR",
    description: "Employee, attendance, leave, announcement, and HR reporting access.",
    permissions: [
      PERMISSIONS.USERS_VIEW,
      PERMISSIONS.USERS_CREATE,
      PERMISSIONS.USERS_UPDATE,
      PERMISSIONS.DEPARTMENTS_VIEW,
      PERMISSIONS.ATTENDANCE_VIEW,
      PERMISSIONS.ATTENDANCE_MANAGE,
      PERMISSIONS.CHAT_VIEW,
      PERMISSIONS.CHAT_SEND,
      PERMISSIONS.CHAT_LOCATION_VIEW,
      PERMISSIONS.TASKS_VIEW,
      PERMISSIONS.TASKS_CREATE,
      PERMISSIONS.TASKS_ASSIGN,
      PERMISSIONS.TASKS_UPDATE,
      PERMISSIONS.REPORTS_VIEW,
      PERMISSIONS.REPORTS_EXPORT,
      PERMISSIONS.NOTIFICATIONS_VIEW,
      PERMISSIONS.NOTIFICATIONS_MANAGE,
      PERMISSIONS.HR_VIEW,
      PERMISSIONS.HR_MANAGE,
    ],
    dataScope: "ORGANIZATION",
    isSystem: true,
  },
  SALES_MANAGER: {
    name: "Sales Manager",
    description: "Assigned-team sales operations, attendance, location, tasks, clients, visits, and reporting.",
    permissions: [
      PERMISSIONS.USERS_VIEW,
      PERMISSIONS.ATTENDANCE_VIEW,
      PERMISSIONS.ATTENDANCE_CHECKIN,
      PERMISSIONS.ATTENDANCE_CHECKOUT,
      PERMISSIONS.LOCATION_VIEW,
      PERMISSIONS.LOCATION_LIVE,
      PERMISSIONS.LOCATION_HISTORY,
      PERMISSIONS.CHAT_VIEW,
      PERMISSIONS.CHAT_SEND,
      PERMISSIONS.CHAT_GROUP_CREATE,
      PERMISSIONS.CHAT_GROUP_MANAGE,
      PERMISSIONS.TASKS_VIEW,
      PERMISSIONS.TASKS_CREATE,
      PERMISSIONS.TASKS_ASSIGN,
      PERMISSIONS.TASKS_UPDATE,
      PERMISSIONS.REPORTS_VIEW,
      PERMISSIONS.REPORTS_EXPORT,
      PERMISSIONS.CLIENTS_VIEW,
      PERMISSIONS.CLIENTS_CREATE,
      PERMISSIONS.CLIENTS_UPDATE,
      PERMISSIONS.VISITS_VIEW,
      PERMISSIONS.VISITS_CREATE,
      PERMISSIONS.VISITS_UPDATE,
      PERMISSIONS.VISITS_CANCEL,
      PERMISSIONS.FOLLOWUPS_VIEW,
      PERMISSIONS.FOLLOWUPS_CREATE,
      PERMISSIONS.FOLLOWUPS_UPDATE,
      PERMISSIONS.FOLLOWUPS_CANCEL,
      PERMISSIONS.CATALOGS_VIEW,
      PERMISSIONS.CATALOGS_MANAGE,
      PERMISSIONS.NOTIFICATIONS_VIEW,
    ],
    dataScope: "TEAM",
    isSystem: true,
  },
  SALES_USER: {
    name: "Sales User",
    description: "Sales and marketing field officer with self-scoped field operations.",
    permissions: FIELD_SELF,
    dataScope: "SELF",
    isSystem: true,
  },
  USER: {
    name: "Legacy Sales User",
    description: "Compatibility role mapped to the Sales User permission set.",
    permissions: FIELD_SELF,
    dataScope: "SELF",
    isSystem: true,
  },
  ACCOUNTS: {
    name: "Accounts",
    description: "Read-only operational and reporting access for authorized financial review.",
    permissions: [
      PERMISSIONS.REPORTS_VIEW,
      PERMISSIONS.REPORTS_EXPORT,
      PERMISSIONS.CLIENTS_VIEW,
      PERMISSIONS.CATALOGS_VIEW,
      PERMISSIONS.TASKS_VIEW,
      PERMISSIONS.CHAT_VIEW,
      PERMISSIONS.CHAT_SEND,
      PERMISSIONS.NOTIFICATIONS_VIEW,
    ],
    dataScope: "ORGANIZATION",
    isSystem: true,
  },
};

export function normalizeRole(role?: string | null): NormalizedAppRole {
  const normalized = String(role || "SALES_USER").trim().toUpperCase();
  if (normalized === "USER") return "SALES_USER";
  if (["SUPER_ADMIN", "ADMIN", "SALES_USER", "HR", "SALES_MANAGER", "ACCOUNTS"].includes(normalized)) {
    return normalized as NormalizedAppRole;
  }
  return "SALES_USER";
}

export function isSalesRole(role?: string | null): boolean {
  const normalized = String(role || "").trim().toUpperCase();
  return normalized === "SALES_USER" || normalized === "USER";
}

export async function ensurePermissionDefinitions(): Promise<void> {
  await PermissionDefinition.bulkWrite(
    PERMISSION_DEFINITIONS.map((permission) => ({
      updateOne: {
        filter: { key: permission.key },
        update: { $set: permission, $setOnInsert: { isSystem: true } },
        upsert: true,
      },
    })),
    { ordered: false },
  );

  await RoleDefinition.bulkWrite(
    Object.entries(DEFAULT_ROLES).map(([key, role]) => ({
      updateOne: {
        filter: { key },
        update: {
          $set: { dataScope: role.dataScope },
          $setOnInsert: {
            key,
            name: role.name,
            description: role.description,
            permissions: role.permissions,
            isSystem: role.isSystem,
            active: true,
          },
        },
        upsert: true,
      },
    })),
    { ordered: false },
  );

  // System roles may already exist from an earlier release, so $setOnInsert
  // alone cannot add newly required permissions. A Sales Manager can also be
  // a field employee and must be able to accept tracking consent, check in,
  // and check out from Harrington Field. Preserve any custom additions while
  // repairing only these mandatory self-service permissions.
  const salesManager = await RoleDefinition.findOne({ key: "SALES_MANAGER" }).lean();
  if (salesManager) {
    const required = [PERMISSIONS.ATTENDANCE_CHECKIN, PERMISSIONS.ATTENDANCE_CHECKOUT];
    const repaired = [...new Set([...(salesManager.permissions ?? []), ...required])].sort();
    if (repaired.length !== (salesManager.permissions ?? []).length) {
      await RoleDefinition.updateOne(
        { key: "SALES_MANAGER" },
        { $set: { permissions: repaired } },
      );
    }
  }

  // HR is an organization-wide authorized viewer for message-time work
  // context. Repair existing system-role rows without overwriting custom
  // additions or explicit user-level denies.
  for (const roleKey of ["SUPER_ADMIN", "HR"] as const) {
    const role = await RoleDefinition.findOne({ key: roleKey }).lean();
    if (role && !(role.permissions ?? []).includes(PERMISSIONS.CHAT_LOCATION_VIEW)) {
      await RoleDefinition.updateOne(
        { key: roleKey },
        { $set: { permissions: [...new Set([...(role.permissions ?? []), PERMISSIONS.CHAT_LOCATION_VIEW])].sort() } },
      );
    }
  }
}

export function applyPermissionOverrides(
  basePermissions: readonly string[],
  permissionAllow: readonly string[] = [],
  permissionDeny: readonly string[] = [],
): string[] {
  const permissions = new Set(basePermissions.map((permission) => permission.toLowerCase()));
  for (const permission of permissionAllow) permissions.add(permission.toLowerCase());
  for (const permission of permissionDeny) permissions.delete(permission.toLowerCase());
  return [...permissions].sort();
}

export async function resolvePermissions(input: {
  id: string;
  role: string;
  roleKey?: string | null;
  permissionAllow?: string[];
  permissionDeny?: string[];
}): Promise<string[]> {
  const roleKey = (input.roleKey || input.role || "SALES_USER").toUpperCase();
  const definition = await RoleDefinition.findOne({ key: roleKey, active: true }).lean();
  const fallback = DEFAULT_ROLES[roleKey] ?? DEFAULT_ROLES[normalizeRole(input.role)];
  return applyPermissionOverrides(
    definition?.permissions ?? fallback?.permissions ?? [],
    input.permissionAllow ?? [],
    input.permissionDeny ?? [],
  );
}


export async function resolveDataScope(input: { role: string; roleKey?: string | null }): Promise<"SELF" | "TEAM" | "ORGANIZATION"> {
  const roleKey = String(input.roleKey || input.role || "SALES_USER").toUpperCase();
  const definition = await RoleDefinition.findOne({ key: roleKey, active: true }).select("dataScope").lean();
  const fallbackRole = normalizeRole(roleKey);
  return definition?.dataScope
    ?? DEFAULT_ROLES[roleKey]?.dataScope
    ?? DEFAULT_ROLES[fallbackRole]?.dataScope
    ?? "SELF";
}

// includeInactive: attendance history and reports must still show employees
// who were deactivated (e.g. left the company); live views do not need them.
export async function scopedEmployeeIds(actor: { id: string; role: string; roleKey?: string }, options: { includeInactive?: boolean } = {}): Promise<string[]> {
  const scope = await resolveDataScope(actor);
  const statusFilter = options.includeInactive ? {} : { status: { $ne: "INACTIVE" } };
  if (scope === "ORGANIZATION") {
    return User.find(statusFilter).distinct("id");
  }
  if (scope === "TEAM") {
    const teamIds = await User.find({
      ...statusFilter,
      $or: [{ managerUserId: actor.id }, { id: actor.id }],
    }).distinct("id");
    return [...new Set([actor.id, ...teamIds])];
  }
  return [actor.id];
}
