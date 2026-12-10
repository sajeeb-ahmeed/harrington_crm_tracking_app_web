import assert from "node:assert/strict";
import { io, type Socket } from "socket.io-client";
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { User } from "@/db/models";
import { createAccessToken } from "@/lib/tokens";
import { assertQaDatabase, sanitizedDatabaseSummary } from "./qa-safety";

type QaUser = { id: string; email: string; employeeId: string; role: string; sessionVersion?: number };
type ChatMessage = { id: string; conversationId: string; text?: string };

const base = (process.env.QA_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const socketPath = process.env.SOCKET_PATH || "/socket.io";
const employeeIds = ["H-9101", "H-9102", "H-9103"] as const;

assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/, "Chat QA is restricted to a local server.");
assertQaDatabase("Realtime chat QA");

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
  const [admin, fieldOne, fieldTwo, fieldThree] = actors;
  const tokens = new Map<string, string>();
  for (const actor of actors) tokens.set(actor.id, await createAccessToken(actor));

  const request = async <T>(actor: QaUser, path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${tokens.get(actor.id)}`,
        "Content-Type": "application/json",
        "X-Client-Platform": "qa-web",
        "X-Harrington-App-Version": "1.1.3",
        "X-Harrington-Build-Number": "7",
        ...(init?.headers || {}),
      },
    });
    const payload = await response.json() as T & { error?: string };
    assert.ok(response.ok, `${path} failed (${response.status}): ${payload.error || JSON.stringify(payload)}`);
    return payload;
  };

  const connect = (actor: QaUser) => new Promise<Socket>((resolve, reject) => {
    const socket = io(base, {
      path: socketPath,
      auth: { token: tokens.get(actor.id) },
      transports: ["websocket", "polling"],
      forceNew: true,
      reconnection: false,
    });
    sockets.push(socket);
    const timer = setTimeout(() => reject(new Error(`Socket connection timed out for ${actor.employeeId}.`)), 8_000);
    socket.once("connect", () => { clearTimeout(timer); resolve(socket); });
    socket.once("connect_error", (error) => { clearTimeout(timer); reject(error); });
  });

  const [adminSocket, oneSocket, twoSocket, threeSocket] = await Promise.all(actors.map(connect));

  const expectExactlyOnce = async (socket: Socket, conversationId: string, action: () => Promise<unknown>) => {
    const received: ChatMessage[] = [];
    const listener = (message: ChatMessage) => {
      if (message.conversationId === conversationId) received.push(message);
    };
    socket.on("message:new", listener);
    await action();
    await waitFor(() => received.length >= 1, 4_000);
    await delay(350);
    socket.off("message:new", listener);
    assert.equal(received.length, 1, `Expected one realtime delivery for ${conversationId}, received ${received.length}.`);
    return received[0];
  };

  const directResult = await request<{ conversation: { id: string } }>(admin, "/api/chat", {
    method: "POST",
    body: JSON.stringify({ action: "CREATE_DIRECT", targetUserId: fieldOne.id }),
  });
  const directId = directResult.conversation.id;
  const directInbound = await expectExactlyOnce(oneSocket, directId, () => request(admin, "/api/chat", {
    method: "POST",
    body: JSON.stringify({ action: "SEND_MESSAGE", conversationId: directId, text: `Direct inbound QA ${new Date().toISOString()}` }),
  }));
  const directOutbound = await expectExactlyOnce(adminSocket, directId, () => request(fieldOne, "/api/chat", {
    method: "POST",
    body: JSON.stringify({ action: "SEND_MESSAGE", conversationId: directId, text: `Direct outbound QA ${new Date().toISOString()}` }),
  }));

  const groupResult = await request<{ conversation: { id: string; name: string } }>(admin, "/api/chat", {
    method: "POST",
    body: JSON.stringify({ action: "CREATE_GROUP", name: `Field Team QA ${new Date().toLocaleTimeString("en-GB", { hour12: false })}`, memberIds: [fieldOne.id, fieldTwo.id, fieldThree.id] }),
  });
  const groupId = groupResult.conversation.id;
  const groupInbound = await Promise.all([
    expectExactlyOnce(oneSocket, groupId, () => request(admin, "/api/chat", {
      method: "POST",
      body: JSON.stringify({ action: "SEND_MESSAGE", conversationId: groupId, text: "Group live delivery verified from Super Admin." }),
    })),
    expectExactlyOnce(twoSocket, groupId, async () => undefined),
    expectExactlyOnce(threeSocket, groupId, async () => undefined),
  ]);
  const groupReply = await Promise.all([
    expectExactlyOnce(adminSocket, groupId, () => request(fieldTwo, "/api/chat", {
      method: "POST",
      body: JSON.stringify({ action: "SEND_MESSAGE", conversationId: groupId, text: "Group peer reply verified from H-9102." }),
    })),
    expectExactlyOnce(oneSocket, groupId, async () => undefined),
    expectExactlyOnce(threeSocket, groupId, async () => undefined),
  ]);

  console.log(JSON.stringify({
    ok: true,
    database: sanitizedDatabaseSummary(),
    sockets: actors.map((actor) => actor.employeeId),
    direct: { conversationId: directId, inboundMessageId: directInbound.id, outboundMessageId: directOutbound.id, deliveriesPerRecipient: 1 },
    group: { conversationId: groupId, name: groupResult.conversation.name, inboundMessageId: groupInbound[0].id, peerReplyMessageId: groupReply[0].id, recipientsVerified: 3, deliveriesPerRecipient: 1 },
  }, null, 2));
} finally {
  sockets.forEach((socket) => socket.disconnect());
  await disconnectDatabase();
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(predicate: () => boolean, timeout: number) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error("Timed out waiting for realtime delivery.");
    await delay(25);
  }
}
