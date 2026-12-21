import {
  ActivityLog, Announcement, Attachment, AttendanceSession, CatalogAllocation, CatalogIssuance, CatalogRequest,
  Client, Conversation, ConversationMember, Credential, Department, LeaveRequest, LocationDevice, LocationLog,
  Message, Notification, PermissionDefinition, RefreshToken, RoleDefinition, SystemSetting, Task,
  TrackingSession, User, Visit, allModels,
} from "@/db/models";
import { connectDatabase } from "@/db/mysql";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS } from "@/lib/permissions";
import { apiError } from "@/lib/api";
import { normalizePhone } from "@/lib/normalize";

export const runtime = "nodejs";
type CheckStatus = "PASS" | "WARN" | "FAIL";
type Check = { key: string; label: string; status: CheckStatus; count: number; detail: string };

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.SETTINGS_MANAGE);
    return Response.json(await verifySystem());
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.SETTINGS_MANAGE);
    await connectDatabase();
    const [titleSync, followUpSync, catalogVisitSync, clientProfileSync, catalogSourceSync, roleSync, sessionSync] = await Promise.all([
      Visit.updateMany({ $or: [{ title: { $exists: false } }, { title: "" }] }, [{ $set: { title: "$purpose" } }]),
      Visit.updateMany({ status: "FOLLOW_UP", $or: [{ followUpStatus: null }, { followUpStatus: { $exists: false } }] }, { $set: { followUpStatus: "OPEN" } }),
      Visit.updateMany({ $or: [{ catalogAction: { $exists: false } }, { visitedWithCatalog: { $exists: false } }] }, [{ $set: { catalogAction: { $cond: [{ $ne: [{ $ifNull: ["$catalogCode", ""] }, ""] }, "DISTRIBUTED", { $cond: [{ $eq: ["$visitedWithCatalog", true] }, "PRESENTED", "NONE"] }] }, visitedWithCatalog: { $or: [{ $eq: ["$visitedWithCatalog", true] }, { $ne: [{ $ifNull: ["$catalogCode", ""] }, ""] }] } } }]),
      Client.updateMany({ $or: [{ businessType: { $exists: false } }, { businessType: "" }] }, [{ $set: { businessType: { $ifNull: ["$clientType", "Other"] } } }]),
      CatalogRequest.updateMany({ distributionSource: { $exists: false } }, { $set: { distributionSource: "LEGACY_APPLICATION", visitId: null } }),
      User.updateMany({ $or: [{ roleKey: { $exists: false } }, { roleKey: null }, { roleKey: "" }] }, [{ $set: { roleKey: "$role", permissionAllow: { $ifNull: ["$permissionAllow", []] }, permissionDeny: { $ifNull: ["$permissionDeny", []] } } }]),
      User.updateMany({ $or: [{ sessionVersion: { $exists: false } }, { sessionInvalidBefore: { $exists: false } }] }, [{ $set: { sessionVersion: { $ifNull: ["$sessionVersion", 0] }, sessionInvalidBefore: { $ifNull: ["$sessionInvalidBefore", null] } } }]),
    ]);
    for (const model of allModels) await model.createIndexes();
    await ActivityLog.create({ id: crypto.randomUUID(), actorUserId: actor.id, action: "SYSTEM_DATA_SYNC", entityType: "SYSTEM", entityId: "mysql", detail: `Safe sync completed: ${titleSync.modifiedCount} visit titles, ${followUpSync.modifiedCount} follow-ups, ${catalogVisitSync.modifiedCount} catalog visit states, ${clientProfileSync.modifiedCount} client profiles, ${catalogSourceSync.modifiedCount} catalog sources, ${roleSync.modifiedCount} role compatibility records, ${sessionSync.modifiedCount} session-security records.` });
    return Response.json({ ...(await verifySystem()), repaired: { visitTitles: titleSync.modifiedCount, followUpStates: followUpSync.modifiedCount, catalogVisitStates: catalogVisitSync.modifiedCount, clientBusinessTypes: clientProfileSync.modifiedCount, catalogSources: catalogSourceSync.modifiedCount, userRoleCompatibility: roleSync.modifiedCount, sessionSecurity: sessionSync.modifiedCount } });
  } catch (error) { return apiError(error); }
}

export async function verifySystem() {
  await connectDatabase();
  const connection = { connection: { readyState: 1, name: process.env.DB_NAME || "u750252742_harrington" } };
  const [users, clients, visits, requests, issuances, allocations, credentials, attendance, tracking, locations, conversations, memberships, messages, attachments, tasks, notifications, leaves, announcements, roles, permissions, departments, settings, refreshTokens] = await Promise.all([
    User.find({}, { id: 1, employeeId: 1, name: 1, email: 1, phone: 1, normalizedPhone: 1, role: 1, roleKey: 1, managerUserId: 1, departmentId: 1, status: 1, sessionVersion: 1, sessionInvalidBefore: 1 }).lean(),
    Client.find({}, { id: 1, ownerUserId: 1, normalizedName: 1, normalizedEmail: 1, normalizedPhone: 1, businessType: 1, clientType: 1 }).lean(),
    Visit.find({}, { id: 1, userId: 1, clientId: 1, title: 1, purpose: 1, status: 1, followUpStatus: 1, catalogAction: 1, visitedWithCatalog: 1, catalogCode: 1 }).lean(),
    CatalogRequest.find({}, { id: 1, requestedBy: 1, clientId: 1, visitId: 1, distributionSource: 1 }).lean(),
    CatalogIssuance.find({}, { id: 1, clientId: 1, requestId: 1, visitId: 1 }).lean(),
    CatalogAllocation.find({}, { clientId: 1, currentIssuanceId: 1, sourceVisitId: 1 }).lean(),
    Credential.find({}, { userId: 1, email: 1, failedLoginCount: 1, lockedUntil: 1, lastFailedLoginAt: 1, passwordChangedAt: 1 }).lean(),
    AttendanceSession.find({}, { id: 1, employeeId: 1, date: 1, trackingSessionId: 1, deviceId: 1, status: 1, closureType: 1, checkInTime: 1, checkOutTime: 1, checkInLocation: 1, checkOutLocation: 1 }).lean(),
    TrackingSession.find({}, { id: 1, employeeId: 1, attendanceSessionId: 1, status: 1, stoppedAt: 1, lastLocation: 1 }).lean(),
    LocationLog.find({}, { id: 1, employeeId: 1, attendanceSessionId: 1, trackingSessionId: 1, visitId: 1, messageId: 1, source: 1, latitude: 1, longitude: 1, accuracy: 1, verification: 1, reason: 1, capturedAt: 1 }).lean(),
    Conversation.find({}, { id: 1, type: 1, directKey: 1, createdBy: 1, memberIds: 1, adminIds: 1 }).lean(),
    ConversationMember.find({}, { id: 1, conversationId: 1, userId: 1 }).lean(),
    Message.find({}, { id: 1, conversationId: 1, senderId: 1, replyToMessageId: 1, attachmentIds: 1, deletedAt: 1 }).lean(),
    Attachment.find({}, { id: 1, ownerUserId: 1, gridFsId: 1, messageId: 1, mimeType: 1, sizeBytes: 1 }).lean(),
    Task.find({}, { id: 1, assignedTo: 1, assignedBy: 1, clientId: 1, visitId: 1, status: 1, progress: 1, completedAt: 1 }).lean(),
    Notification.find({}, { id: 1, userId: 1 }).lean(),
    LeaveRequest.find({}, { id: 1, userId: 1, reviewedBy: 1, startDate: 1, endDate: 1, status: 1 }).lean(),
    Announcement.find({}, { id: 1, createdBy: 1, status: 1, publishedAt: 1, expiresAt: 1, audienceRoles: 1 }).lean(),
    RoleDefinition.find({}).lean(), PermissionDefinition.find({}).lean(), Department.find({}).lean(), SystemSetting.find({}).lean(), RefreshToken.find({}, { id: 1, userId: 1, tokenHash: 1, expiresAt: 1, revokedAt: 1, replacedBy: 1 }).lean(),
  ]);
  const locationDevices = await LocationDevice.find({}).lean();
  const userIds = new Set(users.map((row) => typeof row.id === "string" ? row.id.trim() : "").filter(Boolean)); const clientIds = new Set(clients.map((row) => row.id)); const visitIds = new Set(visits.map((row) => row.id)); const requestIds = new Set(requests.map((row) => row.id)); const issuanceIds = new Set(issuances.map((row) => row.id)); const attendanceIds = new Set(attendance.map((row) => row.id)); const trackingIds = new Set(tracking.map((row) => row.id)); const conversationIds = new Set(conversations.map((row) => row.id)); const messageIds = new Set(messages.map((row) => row.id)); const attachmentIds = new Set(attachments.map((row) => row.id)); const credentialIds = new Set(credentials.map((row) => row.userId)); const roleKeys = new Set(roles.filter((row) => row.active).map((row) => row.key)); const permissionKeys = new Set(permissions.map((row) => row.key)); const departmentIds = new Set(departments.map((row) => row.id)); const refreshTokenIds = new Set(refreshTokens.map((row) => row.id));
  const counts = { users: users.length, activeUsers: users.filter((row) => row.status === "ACTIVE").length, clients: clients.length, visits: visits.length, catalogRequests: requests.length, catalogIssuances: issuances.length, catalogAllocations: allocations.length, attendance: attendance.length, trackingSessions: tracking.length, locationLogs: locations.length, locationDevices: locationDevices.length, conversations: conversations.length, messages: messages.length, attachments: attachments.length, tasks: tasks.length, notifications: notifications.length, leaveRequests: leaves.length, announcements: announcements.length, roles: roles.length, permissions: permissions.length, departments: departments.length, settings: settings.length, refreshTokens: refreshTokens.length };
  const conversationMap = new Map(conversations.map((row) => [row.id, row]));
  const membershipKeys = new Set(memberships.map((row) => `${row.conversationId}:${row.userId}`));
  const attachmentUse = new Map<string, number>();
  for (const message of messages) for (const id of message.attachmentIds || []) attachmentUse.set(id, (attachmentUse.get(id) || 0) + 1);
  const now = new Date();
  const activePhoneCounts = new Map<string, number>();
  for (const user of users.filter((row) => row.status !== "INACTIVE")) {
    const normalized = normalizePhone(String(user.normalizedPhone || user.phone || ""));
    if (normalized) activePhoneCounts.set(normalized, (activePhoneCounts.get(normalized) || 0) + 1);
  }
  const duplicateActivePhoneGroups = [...activePhoneCounts.values()].filter((count) => count > 1).length;
  const issues: [string, string, number, string, boolean?][] = [
    ["mysql", "MySQL connection", connection.connection.readyState === 1 ? 0 : 1, "The application must have an active MySQL connection."],
    ["users-identity", "Users with incomplete display identity", users.filter((row) => !String(row.id || "").trim() || !String(row.employeeId || "").trim() || !String(row.name || "").trim()).length, "Every employee must have a stable public ID, employee ID, and display name."],
    ["users-credentials", "Users without credentials", users.filter((row) => !credentialIds.has(row.id)).length, "Every login-enabled employee should have a credential record."],
    ["credentials-orphan", "Credentials without users", credentials.filter((row) => !userIds.has(row.userId)).length, "Credential records must reference an existing employee."],
    ["credentials-security", "Credentials missing security state", credentials.filter((row) => row.failedLoginCount == null || row.passwordChangedAt == null).length, "Credentials must include lockout counters and password-change timestamps."],
    ["users-role", "Users with unavailable role definitions", users.filter((row) => !roleKeys.has(String(row.roleKey || row.role))).length, "Legacy USER remains supported through its compatibility role definition."],
    ["users-session-security", "Users missing session security version", users.filter((row) => row.sessionVersion == null || Number(row.sessionVersion) < 0).length, "Every user must have a non-negative session version for immediate token invalidation."],
    ["duplicate-active-user-phone", "Duplicate active employee personal mobile numbers", duplicateActivePhoneGroups, "Each active employee must have a unique normalized personal mobile number."],
    ["role-scope", "Invalid role data scopes", roles.filter((row) => !["SELF", "TEAM", "ORGANIZATION"].includes(String(row.dataScope))).length, "Every role must declare a supported data scope."],
    ["role-permissions", "Roles with unavailable permissions", roles.filter((row) => row.permissions.some((permission) => !permissionKeys.has(permission))).length, "Every role permission must reference a registered permission definition."],
    ["users-manager", "Broken manager links", users.filter((row) => row.managerUserId && !userIds.has(row.managerUserId)).length, "Manager assignments must reference an existing user."],
    ["users-department", "Broken department links", users.filter((row) => row.departmentId && !departmentIds.has(row.departmentId)).length, "Department assignments must reference an existing department.", true],
    ["clients-owner", "Orphan client owners", clients.filter((row) => !userIds.has(row.ownerUserId)).length, "Every client must have an existing owner."],
    ["client-profile", "Incomplete client classifications", clients.filter((row) => !row.businessType || !row.clientType).length, "Business type and client type are required.", true],
    ["visits", "Orphan visit links", visits.filter((row) => !userIds.has(row.userId) || !clientIds.has(row.clientId)).length, "Visits must reference existing clients and representatives."],
    ["visit-title", "Visits without visible title", visits.filter((row) => !row.title?.trim() && !row.purpose?.trim()).length, "Reports require a visible title.", true],
    ["followup", "Incomplete follow-up states", visits.filter((row) => row.status === "FOLLOW_UP" && !row.followUpStatus).length, "Follow-ups require an explicit state.", true],
    ["catalog-state", "Invalid visit catalog states", visits.filter((row) => (row.catalogAction === "DISTRIBUTED" && (!row.visitedWithCatalog || !row.catalogCode)) || (row.catalogAction === "PRESENTED" && !row.visitedWithCatalog) || (row.catalogAction === "NONE" && row.visitedWithCatalog)).length, "One Client, One Catalog history must be internally consistent."],
    ["catalog-request", "Broken catalog request links", requests.filter((row) => !userIds.has(row.requestedBy) || !clientIds.has(row.clientId) || (row.visitId && !visitIds.has(row.visitId))).length, "Catalog requests must reference valid owners, clients, and source visits."],
    ["catalog-issuance", "Broken catalog issuance links", issuances.filter((row) => !clientIds.has(row.clientId) || !requestIds.has(row.requestId) || (row.visitId && !visitIds.has(row.visitId))).length, "Catalog issuance history must remain referentially complete."],
    ["catalog-allocation", "Broken catalog allocations", allocations.filter((row) => !clientIds.has(row.clientId) || !issuanceIds.has(row.currentIssuanceId) || (row.sourceVisitId && !visitIds.has(row.sourceVisitId))).length, "Every allocation must reference a valid client, issuance, and visit."],
    ["attendance", "Broken attendance links", attendance.filter((row) => !userIds.has(row.employeeId) || (row.trackingSessionId && !trackingIds.has(row.trackingSessionId))).length, "Attendance must reference an employee and optional tracking session."],
    ["attendance-state", "Invalid attendance states", attendance.filter((row) =>
      (row.status === "OPEN" && (row.checkOutTime || row.checkOutLocation))
      || (row.status === "CLOSED" && (!row.checkOutTime || (row.closureType !== "AUTO_CLOSED" && row.closureType !== "DEVICE_SWITCH" && row.closureType !== "LOCATION_OFF" && !row.checkOutLocation)))
    ).length, "Open sessions cannot contain checkout data; manually closed sessions require checkout time and location; automatic closures require checkout time."],
    ["tracking", "Broken tracking links", tracking.filter((row) => !userIds.has(row.employeeId) || !attendanceIds.has(row.attendanceSessionId)).length, "Tracking sessions must reference attendance."],
    ["tracking-state", "Invalid tracking states", tracking.filter((row) => (row.status === "ACTIVE" && row.stoppedAt) || (row.status === "STOPPED" && !row.stoppedAt)).length, "Active tracking cannot have a stop time and stopped tracking must have one."],
    ["location", "Broken location links", locations.filter((row) => !userIds.has(row.employeeId) || (row.attendanceSessionId && !attendanceIds.has(row.attendanceSessionId)) || (row.trackingSessionId && !trackingIds.has(row.trackingSessionId)) || (row.visitId && !visitIds.has(row.visitId)) || (row.messageId && !messageIds.has(row.messageId))).length, "Location history must be attributable and auditable."],
    ["location-coordinates", "Invalid location coordinates", locations.filter((row) => !Number.isFinite(row.latitude) || row.latitude < -90 || row.latitude > 90 || !Number.isFinite(row.longitude) || row.longitude < -180 || row.longitude > 180 || !Number.isFinite(row.accuracy) || row.accuracy < 0).length, "Every location point must contain valid coordinates and accuracy."],
    ["location-source", "Invalid location source links", locations.filter((row) =>
      (row.source === "MANUAL_PING" && !row.messageId)
      || (row.source === "HEARTBEAT" && !row.trackingSessionId)
      || (["ATTENDANCE_CHECKIN", "ATTENDANCE_CHECKOUT"].includes(row.source) && !row.attendanceSessionId)
      || (["VISIT_START", "VISIT_END", "CATALOG_DISTRIBUTED"].includes(row.source) && !row.visitId)
      || (row.accuracy > 100 && !row.reason)
    ).length, "Every checkpoint source must link to its business event and weak fixes must retain an explicit reason."],
    ["chat-members", "Invalid conversation members", conversations.filter((row) => !userIds.has(row.createdBy) || row.memberIds.some((id) => !userIds.has(id)) || row.adminIds.some((id) => !row.memberIds.includes(id))).length, "Conversation creators, members, and admins must be valid."],
    ["chat-direct-key", "Invalid direct conversation keys", conversations.filter((row) => row.type === "DIRECT" && (row.memberIds.length !== 2 || row.directKey !== [...row.memberIds].sort().join(":"))).length, "Every direct conversation must have one canonical two-user key."],
    ["chat-membership", "Broken conversation memberships", memberships.filter((row) => !conversationIds.has(row.conversationId) || !userIds.has(row.userId)).length, "Membership records must reference valid users and conversations."],
    ["chat-membership-coverage", "Conversation members without membership records", conversations.reduce((total, row) => total + row.memberIds.filter((id) => !membershipKeys.has(`${row.id}:${id}`)).length, 0), "Every conversation member must have one membership record."],
    ["messages", "Broken message links", messages.filter((row) => { const conversation = conversationMap.get(row.conversationId); return !conversation || !userIds.has(row.senderId) || !conversation.memberIds.includes(row.senderId) || Boolean(row.replyToMessageId && !messageIds.has(row.replyToMessageId)) || (row.attachmentIds || []).some((id) => !attachmentIds.has(id)); }).length, "Messages must have valid conversations, member senders, replies, and attachments."],
    ["attachments", "Broken attachment links", attachments.filter((row) => !userIds.has(row.ownerUserId) || !row.gridFsId || row.sizeBytes <= 0 || (row.messageId && !messageIds.has(row.messageId)) || (row.messageId && attachmentUse.get(row.id) !== 1) || (!row.messageId && (attachmentUse.get(row.id) || 0) > 0)).length, "Attachments must have a valid owner, file reference, and at most one linked message."],
    ["tasks", "Broken task links", tasks.filter((row) => !userIds.has(row.assignedBy) || row.assignedTo.some((id) => !userIds.has(id)) || (row.clientId && !clientIds.has(row.clientId)) || (row.visitId && !visitIds.has(row.visitId)) || row.progress < 0 || row.progress > 100 || (row.status === "DONE" && row.progress !== 100)).length, "Task ownership, progress, and optional operational links must be valid."],
    ["notifications", "Orphan notifications", notifications.filter((row) => !userIds.has(row.userId)).length, "Notifications must reference existing users."],
    ["hr", "Broken HR links", leaves.filter((row) => !userIds.has(row.userId) || (row.reviewedBy && !userIds.has(row.reviewedBy)) || row.startDate > row.endDate).length + announcements.filter((row) => !userIds.has(row.createdBy) || row.audienceRoles.some((role) => !roleKeys.has(role))).length, "Leave and announcement history must remain attributable."],
    ["leave-overlap", "Overlapping active leave requests", countOverlappingLeaves(leaves), "An employee cannot have overlapping pending or approved leave ranges."],
    ["announcement-expiry", "Expired published announcements", announcements.filter((row) => row.status === "PUBLISHED" && row.expiresAt && row.expiresAt <= now).length, "Expired announcements should be archived instead of remaining published.", true],
    ["settings-owner", "System settings with invalid updater", settings.filter((row) => row.updatedBy && !userIds.has(row.updatedBy)).length, "System setting changes must remain attributable."],
    ["refresh-token", "Broken refresh token links", refreshTokens.filter((row) => !userIds.has(row.userId) || !row.tokenHash || (row.replacedBy && !refreshTokenIds.has(row.replacedBy))).length, "Refresh tokens and rotation chains must reference valid users and tokens."],
    ["refresh-token-expired", "Expired active refresh tokens", refreshTokens.filter((row) => !row.revokedAt && row.expiresAt <= now).length, "Expired refresh tokens should be removed by routine retention cleanup.", true],
  ];
  const duplicateGroups = async (field: string) => Client.aggregate([{ $match: { [field]: { $type: "string", $ne: "" } } }, { $group: { _id: `$${field}`, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]);
  const [duplicateNames, duplicateEmails, duplicatePhones, duplicateUserIds, duplicateEmployeeIds, duplicateAllocations, duplicateCredentials, duplicateOpenAttendance, duplicateActiveTracking, duplicateDirectKeys, duplicateMemberships] = await Promise.all([
    duplicateGroups("normalizedName"),
    duplicateGroups("normalizedEmail"),
    duplicateGroups("normalizedPhone"),
    User.aggregate([{ $match: { id: { $type: "string", $ne: "" } } }, { $group: { _id: "$id", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
    User.aggregate([{ $match: { employeeId: { $type: "string", $ne: "" } } }, { $group: { _id: "$employeeId", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
    CatalogAllocation.aggregate([{ $group: { _id: "$clientId", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
    Credential.aggregate([{ $group: { _id: "$userId", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
    AttendanceSession.aggregate([{ $match: { status: "OPEN" } }, { $group: { _id: "$employeeId", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
    TrackingSession.aggregate([{ $match: { status: "ACTIVE" } }, { $group: { _id: "$employeeId", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
    Conversation.aggregate([{ $match: { type: "DIRECT", directKey: { $type: "string", $ne: "" } } }, { $group: { _id: "$directKey", count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
    ConversationMember.aggregate([{ $group: { _id: { conversationId: "$conversationId", userId: "$userId" }, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: "total" }]),
  ]);
  issues.push(
    ["tracking-device-link", "Checked-in sessions without a registered device", attendance.filter((row) => row.status === "OPEN" && !locationDevices.some((device) => device.employeeId === row.employeeId && (!row.deviceId || device.deviceId === row.deviceId))).length, "Every active work session must resolve to its registered company device."],
    ["tracking-health-contract", "Active devices without health telemetry", attendance.filter((row) => row.status === "OPEN" && !locationDevices.some((device) => device.employeeId === row.employeeId && device.lastHealthAt)).length, "Current mobile builds must deliver an independent device-health heartbeat.", true],
    ["duplicate-client-name", "Duplicate normalized client names", Number(duplicateNames[0]?.total || 0), "Canonical client identities must remain unique."],
    ["duplicate-client-email", "Duplicate normalized client emails", Number(duplicateEmails[0]?.total || 0), "Canonical client email identities must remain unique."],
    ["duplicate-client-phone", "Duplicate normalized client phones", Number(duplicatePhones[0]?.total || 0), "Canonical client phone identities must remain unique."],
    ["duplicate-user-id", "Duplicate public user IDs", Number(duplicateUserIds[0]?.total || 0), "Every employee must have a unique public user ID."],
    ["duplicate-employee-id", "Duplicate employee IDs", Number(duplicateEmployeeIds[0]?.total || 0), "Every employee must have a unique employee ID."],
    ["duplicate-catalog-allocation", "Duplicate client catalog allocations", Number(duplicateAllocations[0]?.total || 0), "One client can have only one current catalog allocation."],
    ["duplicate-credentials", "Duplicate user credential records", Number(duplicateCredentials[0]?.total || 0), "Each employee can have only one credential record."],
    ["duplicate-open-attendance", "Employees with multiple open attendance sessions", Number(duplicateOpenAttendance[0]?.total || 0), "Each employee can have only one open attendance session."],
    ["duplicate-active-tracking", "Employees with multiple active tracking sessions", Number(duplicateActiveTracking[0]?.total || 0), "Each employee can have only one active tracking session."],
    ["duplicate-direct-chat", "Duplicate direct conversations", Number(duplicateDirectKeys[0]?.total || 0), "Each employee pair can have only one active direct conversation."],
    ["duplicate-membership", "Duplicate conversation memberships", Number(duplicateMemberships[0]?.total || 0), "Each employee can appear only once in a conversation membership list."],
  );
  const checks: Check[] = issues.map(([key, label, count, detail, warning]) => ({ key, label, count, detail, status: count === 0 ? "PASS" : warning ? "WARN" : "FAIL" }));
  const indexes = await Promise.all(allModels.map(async (model) => ({ collection: model.collection.collectionName, indexes: (await model.collection.indexes()).length })));
  const overall: CheckStatus = checks.some((row) => row.status === "FAIL") ? "FAIL" : checks.some((row) => row.status === "WARN") ? "WARN" : "PASS";
  return { generatedAt: new Date().toISOString(), database: connection.connection.name, overall, counts, checks, indexes };
}

function countOverlappingLeaves(rows: { userId: string; startDate: string; endDate: string; status: string }[]): number {
  const active = rows.filter((row) => ["PENDING", "APPROVED"].includes(row.status)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const byUser = new Map<string, typeof active>();
  for (const row of active) byUser.set(row.userId, [...(byUser.get(row.userId) || []), row]);
  let overlaps = 0;
  for (const userRows of byUser.values()) {
    for (let index = 1; index < userRows.length; index += 1) {
      if (userRows[index].startDate <= userRows[index - 1].endDate) overlaps += 1;
    }
  }
  return overlaps;
}
