import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { AttendanceSession, Conversation, LocationLog, Message, RoleDefinition, User } from "@/db/models";
import { ensurePermissionDefinitions, PERMISSIONS } from "@/lib/permissions";
import { createAccessToken } from "@/lib/tokens";
import { assertQaDatabase, sanitizedDatabaseSummary } from "./qa-safety";

type QaUser = {
  id: string;
  email: string;
  employeeId: string;
  role: string;
  sessionVersion?: number;
};

type ApiMessage = {
  id: string;
  conversationId?: string;
  senderId: string;
  locationShared?: boolean;
  location?: { latitude: number; longitude: number; accuracy: number } | null;
  attachments?: Array<{ id: string; mimeType: string }>;
};

const base = (process.env.QA_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/, "Chat location QA is restricted to a local server.");
assertQaDatabase("Chat location QA");

await connectDatabase();
let delegatedOriginal: { permissionAllow: string[]; permissionDeny: string[] } | null = null;
let delegatedUserId = "";
const sockets: Socket[] = [];
let transientRealtimeMessageId = "";
let temporaryAttendanceId = "";

try {
  await ensurePermissionDefinitions();
  const hrRole = await RoleDefinition.findOne({ key: "HR", active: true }).lean();
  assert.ok(hrRole?.permissions.includes(PERMISSIONS.CHAT_LOCATION_VIEW), "The persisted HR role is missing chat.location.view.");
  const [initialAdminRow, fieldRow, delegatedRow] = await Promise.all([
    User.findOne({ status: "ACTIVE", role: "SUPER_ADMIN" }).lean(),
    User.findOne({ status: "ACTIVE", employeeId: "H-9101" }).lean(),
    User.findOne({ status: "ACTIVE", employeeId: "H-9102" }).lean(),
  ]);
  assert.ok(initialAdminRow && fieldRow && delegatedRow, "Super Admin, H-9101, and H-9102 QA accounts are required.");

  const recent = await Message.find({ senderId: fieldRow.id }).sort({ createdAt: -1 }).limit(50).lean();
  const source = recent.find((message) => Boolean(message.location) && (message.attachmentIds?.length ?? 0) > 0);
  assert.ok(source, "Send one checked-in Android attachment message before running location QA.");
  const sourceLocation = source.location;
  assert.ok(sourceLocation, "The checked-in attachment message is missing its work-location snapshot.");
  const sourceConversation = await Conversation.findOne({ id: source.conversationId }).lean();
  assert.ok(sourceConversation, "The attachment message conversation is missing.");
  // Realtime message delivery is scoped to conversation members. A local QA
  // database can contain more than one Super Admin, so select the authorized
  // administrator who actually belongs to this source conversation instead of
  // relying on database insertion order.
  const participantAdmin = await User.findOne({
    id: { $in: sourceConversation.memberIds },
    status: "ACTIVE",
    $or: [{ role: "SUPER_ADMIN" }, { roleKey: "SUPER_ADMIN" }],
  }).lean();
  const adminRow = participantAdmin || initialAdminRow;

  const actor = (row: typeof adminRow): QaUser => ({
    id: row!.id,
    email: row!.email,
    employeeId: row!.employeeId,
    role: row!.roleKey || row!.role,
    sessionVersion: row!.sessionVersion ?? 0,
  });
  const token = async (row: typeof adminRow) => createAccessToken(actor(row));
  const [adminToken, fieldToken] = await Promise.all([token(adminRow), token(fieldRow)]);

  const connect = (accessToken: string) => new Promise<Socket>((resolve, reject) => {
    const socket = io(base, { auth: { token: accessToken }, transports: ["websocket", "polling"], forceNew: true, reconnection: false });
    sockets.push(socket);
    const timer = setTimeout(() => reject(new Error("Chat location socket connection timed out.")), 8_000);
    socket.once("connect", () => { clearTimeout(timer); resolve(socket); });
    socket.once("connect_error", (error) => { clearTimeout(timer); reject(error); });
  });

  const messages = async (accessToken: string) => {
    const response = await fetch(`${base}/api/chat?mode=messages&conversationId=${encodeURIComponent(source.conversationId)}&page=1&limit=100`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const payload = await response.json() as { messages?: ApiMessage[]; error?: string };
    assert.ok(response.ok, `Message query failed (${response.status}): ${payload.error || "unknown error"}`);
    const message = payload.messages?.find((item) => item.id === source.id);
    assert.ok(message, `Message ${source.id} was not returned.`);
    return message;
  };

  const [adminMessage, fieldMessage] = await Promise.all([messages(adminToken), messages(fieldToken)]);
  assert.equal(fieldMessage.locationShared, true);
  assert.equal(fieldMessage.location, null, "Field user received raw coordinates without chat.location.view.");
  assert.equal(adminMessage.locationShared, true);
  assert.ok(adminMessage.location && Number.isFinite(adminMessage.location.latitude), "Super Admin did not receive the authorized location snapshot.");

  // Realtime location messaging is intentionally check-in gated. Keep this QA
  // self-contained by opening a short-lived attendance fixture only when the
  // field account is currently checked out, then remove it in `finally`.
  if (!(await AttendanceSession.exists({ employeeId: fieldRow.id, status: "OPEN" }))) {
    const now = new Date();
    temporaryAttendanceId = randomUUID();
    await AttendanceSession.create({
      id: temporaryAttendanceId,
      employeeId: fieldRow.id,
      date: now.toISOString().slice(0, 10),
      checkInTime: now,
      checkInLocation: sourceLocation,
      status: "OPEN",
      closureType: "MANUAL",
      workingDurationMinutes: 0,
      notes: "Temporary checked-in fixture for chat location QA",
      createdAt: now,
      updatedAt: now,
    });
  }

  const delegatedTokenBeforeGrant = await token(delegatedRow);
  const [adminSocket, delegatedSocket] = await Promise.all([connect(adminToken), connect(delegatedTokenBeforeGrant)]);
  const adminPublic: ApiMessage[] = [];
  const delegatedPublic: ApiMessage[] = [];
  const adminPrivate: Array<{ messageId?: string; location?: ApiMessage["location"] }> = [];
  const delegatedPrivate: Array<{ messageId?: string; location?: ApiMessage["location"] }> = [];
  adminSocket.on("message:new", (message: ApiMessage) => { if (message.conversationId === source.conversationId) adminPublic.push(message); });
  delegatedSocket.on("message:new", (message: ApiMessage) => { if (message.conversationId === source.conversationId) delegatedPublic.push(message); });
  adminSocket.on("message:location", (payload) => adminPrivate.push(payload));
  delegatedSocket.on("message:location", (payload) => delegatedPrivate.push(payload));

  const realtimeResponse = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fieldToken}`, "Content-Type": "application/json", "X-Client-Platform": "native" },
    body: JSON.stringify({
      action: "SEND_MESSAGE",
      conversationId: source.conversationId,
      text: `Automatic location access QA ${new Date().toISOString()}`,
      location: { ...sourceLocation, capturedAt: new Date().toISOString() },
      locationMode: "WORK_SESSION_AUTO",
    }),
  });
  const realtimePayload = await realtimeResponse.json() as { message?: ApiMessage; error?: string };
  assert.ok(realtimeResponse.ok, `Realtime location send failed (${realtimeResponse.status}): ${realtimePayload.error || "unknown error"}`);
  assert.equal(realtimePayload.message?.location, null, "Field sender received raw coordinates in its HTTP response.");
  await new Promise((resolve) => setTimeout(resolve, 600));
  const realtimeMessageId = realtimePayload.message?.id;
  assert.ok(realtimeMessageId, "Realtime location message ID is missing.");
  transientRealtimeMessageId = realtimeMessageId;
  assert.equal(adminPublic.filter((message) => message.id === realtimeMessageId).length, 1);
  assert.equal(delegatedPublic.filter((message) => message.id === realtimeMessageId).length, 1);
  assert.equal(adminPublic.find((message) => message.id === realtimeMessageId)?.location, null, "Generic realtime event leaked coordinates.");
  assert.equal(delegatedPublic.find((message) => message.id === realtimeMessageId)?.location, null, "Unprivileged realtime event leaked coordinates.");
  assert.equal(adminPrivate.filter((payload) => payload.messageId === realtimeMessageId && payload.location).length, 1, "Super Admin did not receive one private location event.");
  assert.equal(delegatedPrivate.filter((payload) => payload.messageId === realtimeMessageId).length, 0, "Unprivileged field user received a private location event.");

  delegatedUserId = delegatedRow.id;
  delegatedOriginal = {
    permissionAllow: [...(delegatedRow.permissionAllow ?? [])],
    permissionDeny: [...(delegatedRow.permissionDeny ?? [])],
  };
  await User.updateOne({ id: delegatedUserId }, {
    $set: {
      permissionAllow: [...new Set([...(delegatedRow.permissionAllow ?? []), PERMISSIONS.CHAT_LOCATION_VIEW])],
      permissionDeny: (delegatedRow.permissionDeny ?? []).filter((permission) => permission !== PERMISSIONS.CHAT_LOCATION_VIEW),
    },
  });
  const delegatedMessage = await messages(await token(delegatedRow));
  assert.ok(delegatedMessage.location, "Explicit chat.location.view delegation did not reveal the authorized snapshot.");

  const attachmentId = adminMessage.attachments?.[0]?.id || source.attachmentIds[0];
  assert.ok(attachmentId, "The QA message has no attachment ID.");
  for (const [label, accessToken] of [["owner", fieldToken], ["admin", adminToken]] as const) {
    const response = await fetch(`${base}/api/chat-attachments?id=${encodeURIComponent(attachmentId)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    assert.ok(response.ok, `${label} attachment download failed (${response.status}).`);
    assert.match(response.headers.get("content-type") || "", /^image\//);
    assert.ok((await response.arrayBuffer()).byteLength > 0, `${label} attachment content was empty.`);
  }

  console.log(JSON.stringify({
    ok: true,
    database: sanitizedDatabaseSummary(),
    conversationId: source.conversationId,
    messageId: source.id,
    attachmentId,
    fieldPayload: "location redacted; locationShared=true",
    superAdminPayload: "location visible",
    delegatedPermissionPayload: "location visible",
    realtime: "generic event redacted; Super Admin private event exactly once",
  }, null, 2));
} finally {
  sockets.forEach((socket) => socket.disconnect());
  if (transientRealtimeMessageId) {
    await LocationLog.deleteMany({ messageId: transientRealtimeMessageId });
    await Message.deleteOne({ id: transientRealtimeMessageId });
  }
  if (temporaryAttendanceId) await AttendanceSession.deleteOne({ id: temporaryAttendanceId });
  if (delegatedOriginal && delegatedUserId) {
    await User.updateOne({ id: delegatedUserId }, { $set: delegatedOriginal });
  }
  await disconnectDatabase();
}
