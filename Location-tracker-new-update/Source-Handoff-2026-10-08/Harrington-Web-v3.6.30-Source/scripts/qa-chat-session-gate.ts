import assert from "node:assert/strict";
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { AttendanceSession, Conversation, ConversationMember, Message, User } from "@/db/models";
import { createAccessToken } from "@/lib/tokens";
import { sanitizedDatabaseSummary } from "./qa-safety";

const base = (process.env.QA_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const qaEmployeeIds = ["H-9101", "H-9102", "H-9103"] as const;

assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/, "Chat session gate QA is restricted to a local server.");

await connectDatabase();
let temporarilyPausedAttendanceId = "";
let qaMessageText = "";
let qaSenderId = "";

try {
  const candidates = await Promise.all(
    qaEmployeeIds.map((employeeId) => User.findOne({ employeeId, status: "ACTIVE" }).lean()),
  );
  const fieldUsers = candidates.filter((user) => {
    const role = String(user?.roleKey || user?.role || "").toUpperCase();
    return user && ["SALES_USER", "SALES_MANAGER", "USER"].includes(role);
  });
  assert.ok(fieldUsers.length, "At least one active H-9101/H-9102/H-9103 field QA account is required.");

  let target = null as (typeof fieldUsers)[number] | null;
  let conversationId = "";
  for (const user of fieldUsers) {
    if (await AttendanceSession.exists({ employeeId: user!.id, status: "OPEN" })) continue;
    const membership = await ConversationMember.findOne({ userId: user!.id }).sort({ joinedAt: -1 }).lean();
    if (!membership) continue;
    const conversation = await Conversation.findOne({ id: membership.conversationId, memberIds: user!.id, isActive: true }).lean();
    if (!conversation) continue;
    target = user;
    conversationId = conversation.id;
    break;
  }

  // Keep the QA deterministic when all field fixtures are checked in for live-
  // map testing. Temporarily pause one fixture's attendance row, verify the
  // native chat gate, and restore the exact row in `finally`.
  if (!target) {
    for (const user of [...fieldUsers].reverse()) {
      const membership = await ConversationMember.findOne({ userId: user!.id }).sort({ joinedAt: -1 }).lean();
      if (!membership) continue;
      const conversation = await Conversation.findOne({ id: membership.conversationId, memberIds: user!.id, isActive: true }).lean();
      if (!conversation) continue;
      const openAttendance = await AttendanceSession.findOne({ employeeId: user!.id, status: "OPEN" }).lean();
      if (!openAttendance) continue;
      temporarilyPausedAttendanceId = openAttendance.id;
      await AttendanceSession.updateOne(
        { id: openAttendance.id, status: "OPEN" },
        { $set: { status: "CLOSED", checkOutTime: new Date(Date.now() - 1_000) } },
      );
      target = user;
      conversationId = conversation.id;
      break;
    }
  }

  assert.ok(target && conversationId, "A checked-out field QA account with an active conversation is required.");
  const token = await createAccessToken({
    id: target.id,
    email: target.email,
    role: target.roleKey || target.role,
    sessionVersion: target.sessionVersion ?? 0,
  });
  const before = await Message.countDocuments({ conversationId, senderId: target.id });
  qaSenderId = target.id;
  qaMessageText = `This checked-out QA message must never be persisted. ${new Date().toISOString()}`;
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Client-Platform": "native",
      "X-Harrington-App-Version": "1.1.3",
      "X-Harrington-Build-Number": "7",
    },
    body: JSON.stringify({
      action: "SEND_MESSAGE",
      conversationId,
      text: qaMessageText,
    }),
  });
  const payload = await response.json() as { error?: string };
  const after = await Message.countDocuments({ conversationId, senderId: target.id });

  assert.equal(response.status, 409, `Expected HTTP 409, received ${response.status}: ${payload.error || "no error"}`);
  assert.equal(payload.error, "Check in from Harrington Field before sending messages.");
  assert.equal(after, before, "The rejected checked-out message changed the persisted message count.");

  console.log(JSON.stringify({
    ok: true,
    database: sanitizedDatabaseSummary(),
    employeeId: target.employeeId,
    conversationId,
    httpStatus: response.status,
    persistedMessagesBefore: before,
    persistedMessagesAfter: after,
    result: "checked-out native field message rejected without persistence",
  }, null, 2));
} finally {
  if (qaSenderId && qaMessageText) {
    await Message.deleteMany({ senderId: qaSenderId, text: qaMessageText });
  }
  if (temporarilyPausedAttendanceId) {
    await AttendanceSession.updateOne(
      { id: temporarilyPausedAttendanceId, status: "CLOSED" },
      { $set: { status: "OPEN", checkOutTime: null } },
    );
  }
  await disconnectDatabase();
}
