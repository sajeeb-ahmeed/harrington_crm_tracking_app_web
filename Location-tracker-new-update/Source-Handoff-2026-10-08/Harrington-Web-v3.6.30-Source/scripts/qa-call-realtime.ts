import assert from "node:assert/strict";
import { io, type Socket } from "socket.io-client";
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { AttendanceSession, Message, User } from "@/db/models";
import { createAccessToken } from "@/lib/tokens";
import { assertQaDatabase, sanitizedDatabaseSummary } from "./qa-safety";

type QaUser = { id: string; email: string; employeeId: string; role: string; sessionVersion?: number };
type CallAck = { ok?: boolean; error?: string; call?: { id: string; conversationId: string } | null };

const base = (process.env.QA_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const socketPath = process.env.SOCKET_PATH || "/socket.io";
const employeeIds = ["H-9101", "H-9102", "H-9103"] as const;

assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/, "Call QA is restricted to a local server.");
assertQaDatabase("Realtime call QA");

const realtimeHealthResponse = await fetch(`${base}/api/realtime-health`);
assert.equal(
  realtimeHealthResponse.status,
  200,
  `The custom realtime server is not running at ${base}; /api/realtime-health returned ${realtimeHealthResponse.status}.`,
);
const realtimeHealth = await realtimeHealthResponse.json() as { ok?: boolean; socketPath?: string };
assert.equal(realtimeHealth.ok, true, "The realtime health endpoint did not report ready.");
assert.equal(realtimeHealth.socketPath, socketPath, "The realtime health endpoint reported a different Socket.IO path.");

await connectDatabase();
const sockets: Socket[] = [];

try {
  const adminRow = await User.findOne({ status: "ACTIVE", role: "SUPER_ADMIN" }).lean();
  assert.ok(adminRow, "An active Super Admin QA user is required.");
  const employeeRows = await Promise.all(employeeIds.map((employeeId) => User.findOne({ employeeId, status: "ACTIVE" }).lean()));
  employeeRows.forEach((row, index) => assert.ok(row, `Missing active QA employee ${employeeIds[index]}.`));

  const actors = [adminRow, ...employeeRows].map((row) => ({
    id: row!.id,
    email: row!.email,
    employeeId: row!.employeeId,
    role: row!.roleKey || row!.role,
    sessionVersion: row!.sessionVersion ?? 0,
  })) as QaUser[];
  const [admin, fieldOne, fieldTwo] = actors;
  const tokens = new Map<string, string>();
  for (const actor of actors) tokens.set(actor.id, await createAccessToken(actor));

  const request = async <T>(actor: QaUser, path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${tokens.get(actor.id)}`,
        "Content-Type": "application/json",
        "X-Client-Platform": "qa-web",
        "X-Harrington-App-Version": "1.2.0",
        "X-Harrington-Build-Number": "12",
        ...(init?.headers || {}),
      },
    });
    const payload = await response.json() as T & { error?: string };
    assert.ok(response.ok, `${path} failed (${response.status}): ${payload.error || JSON.stringify(payload)}`);
    return payload;
  };

  const connect = (actor: QaUser, platform = "web") => new Promise<Socket>((resolve, reject) => {
    const socket = io(base, {
      path: socketPath,
      auth: { token: tokens.get(actor.id), platform },
      transports: ["websocket", "polling"],
      forceNew: true,
      reconnection: false,
    });
    sockets.push(socket);
    const timer = setTimeout(() => reject(new Error(`Socket connection timed out for ${actor.employeeId}.`)), 8_000);
    socket.once("connect", () => { clearTimeout(timer); resolve(socket); });
    socket.once("connect_error", (error) => { clearTimeout(timer); reject(error); });
  });

  const [adminSocket, oneSocket, twoSocket] = await Promise.all([
    connect(admin),
    connect(fieldOne),
    connect(fieldTwo),
  ]);

  const direct = await request<{ conversation: { id: string } }>(admin, "/api/chat", {
    method: "POST",
    body: JSON.stringify({ action: "CREATE_DIRECT", targetUserId: fieldOne.id }),
  });
  const incomingDirect = onceEvent<{ id: string; conversationId: string }>(oneSocket, "call:incoming");
  const directStart = await emitAck(adminSocket, "call:start", {
    conversationId: direct.conversation.id,
    participantIds: [fieldOne.id],
  });
  assert.equal(directStart.ok, true, directStart.error);
  assert.ok(directStart.call?.id, "Direct call did not return an id.");
  assert.equal((await incomingDirect).id, directStart.call.id);

  const directJoined = onceEvent<{ callId: string; joinedUserId: string }>(adminSocket, "call:participant-joined");
  const accepted = await emitAck(oneSocket, "call:accept", { callId: directStart.call.id });
  assert.equal(accepted.ok, true, accepted.error);
  assert.equal((await directJoined).joinedUserId, fieldOne.id);

  const relayed = onceEvent<{ callId: string; fromUserId: string; type: string; data: unknown }>(adminSocket, "call:signal");
  const signalAck = await emitAck(oneSocket, "call:signal", {
    callId: directStart.call.id,
    targetUserId: admin.id,
    type: "offer",
    data: { type: "offer", sdp: "v=0\r\nqa=authorized-relay" },
  });
  assert.equal(signalAck.ok, true, signalAck.error);
  const deliveredSignal = await relayed;
  assert.equal(deliveredSignal.fromUserId, fieldOne.id);
  assert.equal(deliveredSignal.type, "offer");

  const endedDirect = onceEvent<{ callId: string; outcome: string }>(adminSocket, "call:ended");
  assert.equal((await emitAck(oneSocket, "call:leave", { callId: directStart.call.id })).ok, true);
  assert.equal((await endedDirect).outcome, "COMPLETED");
  await waitFor(async () => Boolean(await Message.exists({ conversationId: direct.conversation.id, kind: "CALL", "call.callId": directStart.call!.id })), 4_000);

  const group = await request<{ conversation: { id: string } }>(admin, "/api/chat", {
    method: "POST",
    body: JSON.stringify({
      action: "CREATE_GROUP",
      name: `Audio QA ${new Date().toISOString()}`,
      memberIds: [fieldOne.id, fieldTwo.id],
    }),
  });
  const groupIncomingOne = onceEvent<{ id: string }>(oneSocket, "call:incoming");
  const groupIncomingTwo = onceEvent<{ id: string }>(twoSocket, "call:incoming");
  const groupStart = await emitAck(adminSocket, "call:start", {
    conversationId: group.conversation.id,
    participantIds: [fieldOne.id, fieldTwo.id],
  });
  assert.equal(groupStart.ok, true, groupStart.error);
  assert.ok(groupStart.call?.id, "Group call did not return an id.");
  assert.equal((await groupIncomingOne).id, groupStart.call.id);
  assert.equal((await groupIncomingTwo).id, groupStart.call.id);
  assert.equal((await emitAck(oneSocket, "call:accept", { callId: groupStart.call.id })).ok, true);
  assert.equal((await emitAck(twoSocket, "call:accept", { callId: groupStart.call.id })).ok, true);

  const unauthorizedSignal = await emitAck(twoSocket, "call:signal", {
    callId: groupStart.call.id,
    targetUserId: "not-a-conversation-member",
    type: "ice",
    data: { candidate: "qa" },
  });
  assert.equal(unauthorizedSignal.ok, false, "A signal to a nonparticipant was accepted.");

  assert.equal((await emitAck(twoSocket, "call:leave", { callId: groupStart.call.id })).ok, true);
  assert.equal((await emitAck(oneSocket, "call:leave", { callId: groupStart.call.id })).ok, true);
  await emitAck(adminSocket, "call:leave", { callId: groupStart.call.id });
  await waitFor(async () => Boolean(await Message.exists({ conversationId: group.conversation.id, kind: "CALL", "call.callId": groupStart.call!.id })), 4_000);
  for (const socket of [adminSocket, oneSocket, twoSocket]) {
    const resumed = await emitAck(socket, "call:resume", {});
    assert.equal(resumed.call, null, "A completed QA call remained resumable.");
  }

  let checkedOut: QaUser | undefined;
  for (const actor of actors.slice(1)) {
    if (!(await AttendanceSession.exists({ employeeId: actor.id, status: "OPEN" }))) {
      checkedOut = actor;
      break;
    }
  }
  let nativeGate = "not-run-no-checked-out-user";
  if (checkedOut) {
    const checkedOutNow = !(await AttendanceSession.exists({ employeeId: checkedOut.id, status: "OPEN" }));
    if (checkedOutNow) {
      const nativeSocket = await connect(checkedOut, "native");
      const target = checkedOut.id === fieldOne.id ? fieldTwo : fieldOne;
      const gatedConversation = await request<{ conversation: { id: string } }>(admin, "/api/chat", {
        method: "POST",
        body: JSON.stringify({ action: "CREATE_DIRECT", targetUserId: checkedOut.id }),
      });
      const gateResult = await emitAck(nativeSocket, "call:start", {
        conversationId: gatedConversation.conversation.id,
        participantIds: [target.id],
      });
      assert.equal(gateResult.ok, false);
      assert.match(gateResult.error || "", /check in/i);
      nativeGate = "checked-out native field call rejected";
    }
  }

  console.log(JSON.stringify({
    ok: true,
    database: sanitizedDatabaseSummary(),
    direct: { participants: 2, signalingRelay: "authorized", history: "persisted" },
    group: { participants: 3, nonparticipantSignal: "rejected", history: "persisted" },
    nativeSessionGate: nativeGate,
  }, null, 2));
} finally {
  sockets.forEach((socket) => socket.disconnect());
  await disconnectDatabase();
}

function emitAck(socket: Socket, event: string, payload: unknown): Promise<CallAck> {
  return socket.timeout(8_000).emitWithAck(event, payload) as Promise<CallAck>;
}

function onceEvent<T>(socket: Socket, event: string, timeout = 8_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for ${event}.`));
    }, timeout);
    const onEvent = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, onEvent);
  });
}

async function waitFor(predicate: () => Promise<boolean>, timeout: number) {
  const started = Date.now();
  while (!(await predicate())) {
    if (Date.now() - started > timeout) throw new Error("Timed out waiting for persisted call history.");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
