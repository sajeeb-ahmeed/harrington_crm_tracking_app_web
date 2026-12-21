import { LOCATION_OFF_ACTIONS, type LocationOffAction } from "@/lib/domain/location-off";
import { randomUUID } from "node:crypto";
import { Department, PermissionDefinition, RoleDefinition, SystemSetting, User } from "@/db/models";
import { getActor, hasPermission, requirePermission } from "@/lib/auth";
import { PERMISSIONS } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { jsonError } from "@/lib/request";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    const canViewRoles = hasPermission(actor, PERMISSIONS.ROLES_VIEW);
    const canViewDepartments = hasPermission(actor, PERMISSIONS.DEPARTMENTS_VIEW);
    const canSettings = hasPermission(actor, PERMISSIONS.SETTINGS_MANAGE);
    if (!canViewRoles && !canViewDepartments && !canSettings) return Response.json({ error: "Administration access is not authorized." }, { status: 403 });
    const [roles, permissions, departments, settings, managers] = await Promise.all([
      canViewRoles ? RoleDefinition.find().sort({ isSystem: -1, name: 1 }).lean() : [],
      canViewRoles ? PermissionDefinition.find().sort({ category: 1, name: 1 }).lean() : [],
      canViewDepartments ? Department.find().sort({ name: 1 }).lean() : [],
      canSettings ? SystemSetting.find().sort({ category: 1, key: 1 }).lean() : [],
      canViewDepartments ? User.find({ status: "ACTIVE", $or: [{ role: { $in: ["SUPER_ADMIN", "ADMIN", "HR", "SALES_MANAGER"] } }, { roleKey: { $in: ["SUPER_ADMIN", "ADMIN", "HR", "SALES_MANAGER"] } }] }).select("id name employeeId role roleKey designation").lean() : [],
    ]);
    return Response.json({ roles, permissions, departments, settings, managers });
  } catch (error) {
    return jsonError(error, "Could not load administration configuration.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "").toUpperCase();
    if (action === "ROLE") {
      requirePermission(actor, PERMISSIONS.ROLES_MANAGE);
      const key = keyValue(body.key);
      const name = required(body.name, "Role name", 120);
      if (await RoleDefinition.exists({ key })) return Response.json({ error: "A role with this key already exists." }, { status: 409 });
      const permissions = Array.isArray(body.permissions) ? [...new Set(body.permissions.map((item) => String(item).toLowerCase()))] : [];
      const validCount = await PermissionDefinition.countDocuments({ key: { $in: permissions } });
      if (validCount !== permissions.length) return Response.json({ error: "One or more permissions are invalid." }, { status: 400 });
      const dataScope = scopeValue(body.dataScope);
      const role = await RoleDefinition.create({ key, name, description: optional(body.description, 500), permissions, dataScope, isSystem: false, active: true });
      await audit({ actorUserId: actor.id, action: "ROLE_CREATED", entityType: "ROLE", entityId: key, detail: `Created role “${name}” with ${permissions.length} permissions.` });
      return Response.json({ role: role.toObject() }, { status: 201 });
    }
    if (action === "DEPARTMENT") {
      requirePermission(actor, PERMISSIONS.DEPARTMENTS_MANAGE);
      const key = keyValue(body.key);
      const name = required(body.name, "Department name", 120);
      if (await Department.exists({ key })) return Response.json({ error: "A department with this key already exists." }, { status: 409 });
      const managerUserId = body.managerUserId ? String(body.managerUserId) : null;
      if (managerUserId && !(await User.exists({ id: managerUserId, status: "ACTIVE" }))) return Response.json({ error: "Department manager is unavailable." }, { status: 400 });
      const department = await Department.create({ id: randomUUID(), key, name, description: optional(body.description, 500), managerUserId, status: "ACTIVE" });
      await audit({ actorUserId: actor.id, action: "DEPARTMENT_CREATED", entityType: "DEPARTMENT", entityId: department.id, detail: `Created department “${name}”.` });
      return Response.json({ department: department.toObject() }, { status: 201 });
    }
    return Response.json({ error: "Unsupported administration action." }, { status: 400 });
  } catch (error) {
    return jsonError(error, "Could not create administration record.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "").toUpperCase();
    if (action === "ROLE") {
      requirePermission(actor, PERMISSIONS.ROLES_MANAGE);
      const key = keyValue(body.key);
      const role = await RoleDefinition.findOne({ key });
      if (!role) return Response.json({ error: "Role not found." }, { status: 404 });
      if (typeof body.name === "string") role.name = required(body.name, "Role name", 120);
      if (typeof body.description === "string") role.description = optional(body.description, 500);
      if (Array.isArray(body.permissions)) {
        const permissions = [...new Set(body.permissions.map((item) => String(item).toLowerCase()))];
        const validCount = await PermissionDefinition.countDocuments({ key: { $in: permissions } });
        if (validCount !== permissions.length) return Response.json({ error: "One or more permissions are invalid." }, { status: 400 });
        role.permissions = permissions;
      }
      if (typeof body.dataScope === "string") role.dataScope = scopeValue(body.dataScope);
      if (typeof body.active === "boolean" && !role.isSystem) role.active = body.active;
      await role.save();
      await audit({ actorUserId: actor.id, action: "ROLE_UPDATED", entityType: "ROLE", entityId: key, detail: `Updated role “${role.name}”.` });
      return Response.json({ role: role.toObject() });
    }
    if (action === "DEPARTMENT") {
      requirePermission(actor, PERMISSIONS.DEPARTMENTS_MANAGE);
      const id = required(body.id, "Department ID", 100);
      const department = await Department.findOne({ id });
      if (!department) return Response.json({ error: "Department not found." }, { status: 404 });
      if (typeof body.name === "string") department.name = required(body.name, "Department name", 120);
      if (typeof body.description === "string") department.description = optional(body.description, 500);
      if (body.managerUserId === null || body.managerUserId === "") department.managerUserId = null;
      else if (typeof body.managerUserId === "string") {
        if (!(await User.exists({ id: body.managerUserId, status: "ACTIVE" }))) return Response.json({ error: "Department manager is unavailable." }, { status: 400 });
        department.managerUserId = body.managerUserId;
      }
      if (typeof body.status === "string" && ["ACTIVE", "INACTIVE"].includes(body.status)) department.status = body.status as "ACTIVE" | "INACTIVE";
      await department.save();
      await audit({ actorUserId: actor.id, action: "DEPARTMENT_UPDATED", entityType: "DEPARTMENT", entityId: id, detail: `Updated department “${department.name}”.` });
      return Response.json({ department: department.toObject() });
    }
    if (action === "SETTING") {
      requirePermission(actor, PERMISSIONS.SETTINGS_MANAGE);
      const key = String(body.key || "").trim().toLowerCase();
      const setting = await SystemSetting.findOne({ key });
      if (!setting) return Response.json({ error: "Setting not found. New settings must be added through a reviewed release." }, { status: 404 });
      setting.value = validateSettingValue(key, body.value);
      setting.updatedBy = actor.id;
      await setting.save();
      await audit({ actorUserId: actor.id, action: "SETTING_UPDATED", entityType: "SETTING", entityId: key, detail: `Updated system setting ${key}.` });
      return Response.json({ setting: setting.toObject() });
    }
    return Response.json({ error: "Unsupported administration action." }, { status: 400 });
  } catch (error) {
    return jsonError(error, "Could not update administration configuration.");
  }
}

function required(value: unknown, label: string, maximum: number): string {
  const result = String(value || "").trim();
  if (!result) throw new Error(`${label} is required.`);
  return result.slice(0, maximum);
}
function optional(value: unknown, maximum: number): string { return String(value || "").trim().slice(0, maximum); }
function keyValue(value: unknown): string {
  const key = String(value || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  if (!key || key.length > 80) throw new Error("A valid role or department key is required.");
  return key;
}

function scopeValue(value: unknown): "SELF" | "TEAM" | "ORGANIZATION" {
  const scope = String(value || "SELF").trim().toUpperCase();
  if (!["SELF", "TEAM", "ORGANIZATION"].includes(scope)) throw new Error("Role data scope must be SELF, TEAM, or ORGANIZATION.");
  return scope as "SELF" | "TEAM" | "ORGANIZATION";
}

function validateSettingValue(key: string, value: unknown): unknown {
  if (key === "location.tracking_interval_seconds") {
    const interval = boundedInteger(value, 5, 5, "Tracking interval");
    return interval;
  }
  if (key === "location.minimum_movement_meters") return boundedNumber(value, 0, 10000, "Minimum movement");
  if (key === "location.archive_after_days") return boundedInteger(value, 30, 3650, "Location archive threshold");
  if (key === "location.retention_days") return boundedInteger(value, 90, 3650, "Location retention");
  if (key === "attendance.tracking_enabled") {
    if (typeof value !== "boolean") throw new Error("Attendance tracking enabled must be true or false.");
    return value;
  }
  if (key === "attendance.location_off_action") {
    const action = String(value || "").trim().toUpperCase();
    if (!LOCATION_OFF_ACTIONS.includes(action as LocationOffAction)) throw new Error("Location-off action must be ALERT or CHECK_OUT.");
    return action;
  }
  if (key === "chat.location_keywords") {
    if (!Array.isArray(value) || value.length > 100) throw new Error("Location keywords must be an array with no more than 100 values.");
    const keywords = [...new Set(value.map((entry) => String(entry).trim().toLowerCase()).filter(Boolean))];
    if (!keywords.length || keywords.some((entry) => entry.length > 40)) throw new Error("Location keywords must contain values between 1 and 40 characters.");
    return keywords;
  }
  if (key === "system.timezone") {
    const timezone = String(value || "").trim();
    try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date()); }
    catch { throw new Error("System timezone must be a valid IANA timezone such as Asia/Dhaka."); }
    return timezone;
  }
  if (key === "mobile.minimum_supported_build") return boundedInteger(value, 1, 100000, "Minimum supported build");
  if (["mobile.current_app_version", "mobile.current_runtime_version"].includes(key)) {
    const version = String(value || "").trim();
    if (!/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(version)) throw new Error("Mobile version must use semantic versioning, for example 1.3.2.");
    return version;
  }
  if (key === "mobile.latest_update_id") {
    const updateId = String(value || "").trim();
    if (updateId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(updateId)) throw new Error("Latest update ID must be a valid UUID.");
    return updateId;
  }
  if (key === "mobile.latest_android_apk_url") {
    const apkUrl = String(value || "").trim();
    if (!apkUrl) return "";
    const parsed = new URL(apkUrl);
    if (parsed.protocol !== "https:") throw new Error("Android APK URL must use HTTPS.");
    return apkUrl;
  }
  if (key === "mobile.update_enforcement") {
    const mode = String(value || "").trim().toUpperCase();
    if (!["WARN", "REQUIRE_UPDATE"].includes(mode)) throw new Error("Update enforcement must be WARN or REQUIRE_UPDATE.");
    return mode;
  }
  throw new Error("This setting is not supported by the current reviewed release.");
}
function boundedInteger(value: unknown, minimum: number, maximum: number, label: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${label} must be a whole number between ${minimum} and ${maximum}.`);
  return parsed;
}
function boundedNumber(value: unknown, minimum: number, maximum: number, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${label} must be between ${minimum} and ${maximum}.`);
  return parsed;
}
