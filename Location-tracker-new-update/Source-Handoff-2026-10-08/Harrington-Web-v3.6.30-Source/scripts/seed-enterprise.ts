import { createHash } from "node:crypto";
import { connectDatabase, disconnectDatabase } from "../db/mysql";
import {
  Announcement, AttendanceSession, Conversation, ConversationMember, LeaveRequest,
  LocationLog, Message, Notification, Task, User,
} from "../db/models";
import { ensureEnterpriseDefaults } from "../db/enterprise-defaults";
import { assertDemoSeedAllowed, sanitizedDatabaseSummary } from "./qa-safety";

function stableId(key: string): string {
  const hex = createHash("sha256").update(`harrington-enterprise:${key}`).digest("hex").slice(0, 32);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
}
function daysFromNow(days: number, hour = 10): Date { const date = new Date(); date.setDate(date.getDate() + days); date.setHours(hour, 0, 0, 0); return date; }
function businessDate(date: Date): string { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(date); }

async function main() {
  assertDemoSeedAllowed();
  console.log(JSON.stringify({ safety: sanitizedDatabaseSummary() }));
  await connectDatabase();
  await ensureEnterpriseDefaults();
  const users = await User.find({ status: "ACTIVE" }).sort({ createdAt: 1 }).lean();
  if (users.length < 2) throw new Error("At least two active users are required. Existing users are never created or reset by this seed.");
  const superAdmin = users.find((u) => (u.roleKey || u.role) === "SUPER_ADMIN") || users[0];
  const fieldUsers = users.filter((u) => ["USER", "SALES_USER", "SALES_MANAGER"].includes(String(u.roleKey || u.role)));
  const primary = fieldUsers[0] || users[1];
  const secondary = fieldUsers[1] || users.find((u) => u.id !== primary.id) || users[0];

  const checkIn = daysFromNow(-1, 9); const checkOut = daysFromNow(-1, 17);
  const attendanceId = stableId("attendance-yesterday");
  await AttendanceSession.updateOne({ id: attendanceId }, { $setOnInsert: {
    id: attendanceId, employeeId: primary.id, date: businessDate(checkIn), checkInTime: checkIn,
    checkInLocation: { latitude: 23.7925, longitude: 90.4078, accuracy: 18, capturedAt: checkIn },
    checkOutTime: checkOut, checkOutLocation: { latitude: 23.7932, longitude: 90.4081, accuracy: 15, capturedAt: checkOut },
    status: "CLOSED", workingDurationMinutes: 480, trackingSessionId: null, notes: "Enterprise workflow verification record.",
  } }, { upsert: true });
  for (const [source, date, latitude, longitude] of [["CHECK_IN", checkIn, 23.7925, 90.4078], ["CHECK_OUT", checkOut, 23.7932, 90.4081]] as const) {
    const id = stableId(`location-${source}`);
    await LocationLog.updateOne({ id }, { $setOnInsert: { id, employeeId: primary.id, attendanceSessionId: attendanceId, trackingSessionId: null, messageId: null, source, latitude, longitude, accuracy: 18, capturedAt: date, createdAt: date } }, { upsert: true });
  }

  const taskRows = [
    { key: "client-followup", title: "Complete priority client follow-up", priority: "HIGH", status: "IN_PROGRESS", progress: 45, dueDate: daysFromNow(1) },
    { key: "weekly-report", title: "Submit weekly field activity report", priority: "MEDIUM", status: "TODO", progress: 0, dueDate: daysFromNow(3) },
    { key: "catalog-audit", title: "Verify catalog distribution records", priority: "CRITICAL", status: "BLOCKED", progress: 25, dueDate: daysFromNow(-1) },
  ];
  for (const row of taskRows) {
    const id = stableId(`task-${row.key}`);
    await Task.updateOne({ id }, { $setOnInsert: { id, title: row.title, description: "Seeded with deterministic upsert so the complete task workflow can be verified safely.", status: row.status, priority: row.priority, assignedTo: [primary.id], assignedBy: superAdmin.id, dueDate: row.dueDate, clientId: null, visitId: null, progress: row.progress, completionNote: null, completedAt: null } }, { upsert: true });
  }

  const conversationId = stableId("management-field-group");
  const memberIds = [...new Set([superAdmin.id, primary.id, secondary.id])];
  await Conversation.updateOne({ id: conversationId }, { $setOnInsert: { id: conversationId, type: "GROUP", name: "Field Operations", createdBy: superAdmin.id, memberIds, adminIds: [superAdmin.id], lastMessageAt: daysFromNow(0), isActive: true } }, { upsert: true });
  for (const userId of memberIds) {
    const id = stableId(`member-${conversationId}-${userId}`);
    await ConversationMember.updateOne({ conversationId, userId }, { $setOnInsert: { id, conversationId, userId, role: userId === superAdmin.id ? "ADMIN" : "MEMBER", joinedAt: daysFromNow(-7), lastReadAt: null, muted: false } }, { upsert: true });
  }
  const messageId = stableId("welcome-message");
  await Message.updateOne({ id: messageId }, { $setOnInsert: { id: messageId, conversationId, senderId: superAdmin.id, text: "Use this group for verified operational updates. Location is attached only when explicitly captured in the active CRM browser.", replyToMessageId: null, attachmentIds: [], location: null, editedAt: null, deletedAt: null } }, { upsert: true });
  await Conversation.updateOne({ id: conversationId }, { $set: { lastMessageAt: new Date() } });

  const leaveId = stableId("sample-leave");
  await LeaveRequest.updateOne({ id: leaveId }, { $setOnInsert: { id: leaveId, userId: primary.id, type: "CASUAL", startDate: businessDate(daysFromNow(7)), endDate: businessDate(daysFromNow(7)), reason: "Personal appointment", status: "PENDING", reviewedBy: null, reviewNote: null, reviewedAt: null } }, { upsert: true });
  const announcementId = stableId("privacy-announcement");
  await Announcement.updateOne({ id: announcementId }, { $setOnInsert: { id: announcementId, title: "Location privacy and active-browser tracking", body: "The CRM captures GPS only after permission and while the browser is active. Closing the browser stops web tracking.", audienceRoles: ["SUPER_ADMIN", "ADMIN", "HR", "SALES_MANAGER", "SALES_USER", "USER", "ACCOUNTS"], createdBy: superAdmin.id, status: "PUBLISHED", publishedAt: new Date(), expiresAt: null } }, { upsert: true });

  const notificationId = stableId("task-notification");
  await Notification.updateOne({ id: notificationId }, { $setOnInsert: { id: notificationId, userId: primary.id, type: "TASK_ASSIGNED", title: "Priority task assigned", message: "Review the task queue and update progress from the CRM.", priority: "HIGH", actionUrl: "/?view=tasks", entityType: "TASK", entityId: stableId("task-client-followup"), readAt: null, createdAt: new Date() } }, { upsert: true });

  console.log(JSON.stringify({ ok: true, database: sanitizedDatabaseSummary().database, usersReused: memberIds.length, deterministicRecords: { attendance: 1, locations: 2, tasks: taskRows.length, conversations: 1, messages: 1, leaveRequests: 1, announcements: 1, notifications: 1 }, note: "No user, credential, client, visit, or existing operational record was deleted or reset." }, null, 2));
  await disconnectDatabase();
}

main().catch((error) => { console.error(error); process.exit(1); });
