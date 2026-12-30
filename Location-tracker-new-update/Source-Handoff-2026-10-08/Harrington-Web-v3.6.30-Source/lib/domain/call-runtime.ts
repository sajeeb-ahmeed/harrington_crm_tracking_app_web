import { randomUUID } from "node:crypto";
import type { Server as SocketIOServer, Socket } from "socket.io";
import {
  AttendanceSession,
  Conversation,
  Message,
  User,
} from "@/db/models";
import { audit } from "@/lib/audit";
import { requiresActiveMobileChatSession } from "@/lib/domain/mobile-chat-session";
import { logger } from "@/lib/logger";
import { notifyUsers } from "@/lib/notify";
import { PERMISSIONS } from "@/lib/permissions";
import { sendPushToUsers, sendSilentPushToUsers } from "@/lib/push";

type ParticipantStatus = "INVITED" | "JOINED" | "DECLINED" | "LEFT" | "MISSED";
type CallOutcome = "COMPLETED" | "MISSED" | "DECLINED" | "CANCELLED";
type Ack = (result: Record<string, unknown>) => void;

type CallParticipant = {
  userId: string;
  status: ParticipantStatus;
  joinedAt: Date | null;
  leftAt: Date | null;
};

type ActiveCall = {
  id: string;
  conversationId: string;
  conversationName: string;
  conversationType: "DIRECT" | "GROUP";
  createdBy: string;
  createdAt: Date;
  startedAt: Date | null;
  participants: Map<string, CallParticipant>;
  /** Colleagues whose phone confirmed that it is ringing. */
  ringingUserIds: Set<string>;
  profiles: Array<{ id: string; name: string; employeeId: string; photoKey: string | null; designation: string }>;
  ringTimer: ReturnType<typeof setTimeout>;
  maxTimer: ReturnType<typeof setTimeout>;
  alertTimer: ReturnType<typeof setTimeout>;
  ending: boolean;
};

const calls = new Map<string, ActiveCall>();
const callByConversation = new Map<string, string>();
const MAX_PARTICIPANTS = 6;
const RING_TIMEOUT_MS = 45_000;
// A phone that got the silent message confirms within a few seconds. When it
// does not, an ordinary notification follows, which Android shows by itself.
const RING_CONFIRM_MS = 7_000;
const MAX_CALL_MS = 8 * 60 * 60_000;
const DISCONNECT_GRACE_MS = 20_000;

export function registerCallHandlers(io: SocketIOServer, socket: Socket): void {
  const userId = String(socket.data.userId);

  socket.on("call:start", async (payload: { conversationId?: unknown; participantIds?: unknown }, acknowledge?: Ack) => {
    const ack = safeAck(acknowledge);
    try {
      requireSocketPermission(socket, PERMISSIONS.CHAT_SEND);
      await requireActiveSession(socket, userId);
      const conversationId = safeId(payload?.conversationId, "conversation");
      const conversation = await Conversation.findOne({ id: conversationId, isActive: true, memberIds: userId }).lean();
      if (!conversation) throw new Error("This conversation is unavailable or unauthorized.");
      if (callByConversation.has(conversationId)) throw new Error("A call is already active in this conversation.");

      const requested = Array.isArray(payload?.participantIds) ? payload.participantIds.map(String) : [];
      const memberSet = new Set(conversation.memberIds.map(String));
      const participantIds = [...new Set([userId, ...(requested.length ? requested : conversation.memberIds).map(String)])]
        .filter((id) => memberSet.has(id));
      if (participantIds.length < 2) throw new Error("Choose at least one colleague for this call.");
      if (participantIds.length > MAX_PARTICIPANTS) throw new Error(`Group calls support up to ${MAX_PARTICIPANTS} participants.`);

      const profiles = await User.find({ id: { $in: participantIds }, status: "ACTIVE" })
        .select("id name employeeId photoKey designation")
        .lean();
      if (profiles.length !== participantIds.length) throw new Error("One or more call participants are unavailable.");
      const id = randomUUID();
      const createdAt = new Date();
      const participants = new Map(participantIds.map((idValue) => [idValue, {
        userId: idValue,
        status: idValue === userId ? "JOINED" as const : "INVITED" as const,
        joinedAt: idValue === userId ? createdAt : null,
        leftAt: null,
      }]));
      const call = {
        id,
        conversationId,
        conversationName: conversation.name || "",
        conversationType: conversation.type,
        createdBy: userId,
        createdAt,
        startedAt: null,
        participants,
        ringingUserIds: new Set<string>(),
        profiles: profiles.map((profile) => ({
          id: profile.id,
          name: profile.name,
          employeeId: profile.employeeId,
          photoKey: profile.photoKey,
          designation: profile.designation,
        })),
        ringTimer: setTimeout(() => void expireInvitations(io, id), RING_TIMEOUT_MS),
        maxTimer: setTimeout(() => void finishCall(io, id, "COMPLETED", "system-time-limit"), MAX_CALL_MS),
        alertTimer: setTimeout(() => sendPlainAlert(id), RING_CONFIRM_MS),
        ending: false,
      } satisfies ActiveCall;
      call.ringTimer.unref?.();
      call.maxTimer.unref?.();
      call.alertTimer.unref?.();
      calls.set(id, call);
      callByConversation.set(conversationId, id);

      const snapshot = presentCall(call);
      const recipients = participantIds.filter((idValue) => idValue !== userId);
      for (const recipientId of recipients) io.to(`user:${recipientId}`).emit("call:incoming", snapshot);
      void notifyUsers(recipients, {
        type: "CHAT_CALL_INCOMING",
        title: `${profileName(call, userId)} is calling`,
        message: conversation.type === "GROUP" ? `Incoming group audio call in ${conversation.name || "your team chat"}.` : "Incoming Harrington audio call.",
        priority: "HIGH",
        actionUrl: `harrington-field://call/${id}`,
        entityType: "CALL",
        entityId: id,
        // The phones are called separately below.
        push: false,
      }).catch(() => undefined);
      void sendSilentPushToUsers(recipients, callAlertData(call), { ttlSeconds: remainingRingSeconds(call), ringsBySilentPush: true }).catch(() => undefined);
      void sendPushToUsers(recipients, plainCallAlert(call), { ringsBySilentPush: false }).catch(() => undefined);
      void audit({ actorUserId: userId, action: "CHAT_CALL_STARTED", entityType: "CALL", entityId: id, detail: `Started an audio call with ${participantIds.length} participants.`, metadata: { conversationId } }).catch(() => undefined);
      ack({ ok: true, call: snapshot });
    } catch (error) {
      ack({ ok: false, error: callError(error) });
    }
  });

  // The called phone confirms that it rings, so the caller sees "Ringing" and
  // no second, plain notification follows.
  socket.on("call:ringing", (payload: { callId?: unknown }) => {
    try {
      const call = requireParticipantCall(payload?.callId, userId);
      if (call.participants.get(userId)?.status !== "INVITED" || call.ringingUserIds.has(userId)) return;
      call.ringingUserIds.add(userId);
      io.to(`user:${call.createdBy}`).emit("call:ringing", { callId: call.id, userId });
    } catch {
      // The call ended in the meantime.
    }
  });

  socket.on("call:accept", async (payload: { callId?: unknown }, acknowledge?: Ack) => {
    const ack = safeAck(acknowledge);
    try {
      requireSocketPermission(socket, PERMISSIONS.CHAT_SEND);
      await requireActiveSession(socket, userId);
      const call = requireParticipantCall(payload?.callId, userId);
      const participant = call.participants.get(userId)!;
      if (participant.status === "DECLINED" || participant.status === "LEFT" || participant.status === "MISSED") throw new Error("This call is no longer available.");
      if (participant.status !== "JOINED") {
        participant.status = "JOINED";
        participant.joinedAt = new Date();
        if (!call.startedAt) call.startedAt = participant.joinedAt;
      }
      const joinedUserIds = joinedParticipants(call);
      const event = { callId: call.id, joinedUserId: userId, joinedUserIds };
      for (const id of joinedUserIds) io.to(`user:${id}`).emit("call:participant-joined", event);
      void audit({ actorUserId: userId, action: "CHAT_CALL_ACCEPTED", entityType: "CALL", entityId: call.id, detail: "Accepted an audio call.", metadata: { conversationId: call.conversationId } }).catch(() => undefined);
      ack({ ok: true, call: presentCall(call) });
    } catch (error) {
      ack({ ok: false, error: callError(error) });
    }
  });

  socket.on("call:decline", async (payload: { callId?: unknown }, acknowledge?: Ack) => {
    const ack = safeAck(acknowledge);
    try {
      const call = requireParticipantCall(payload?.callId, userId);
      const participant = call.participants.get(userId)!;
      if (participant.status === "INVITED") {
        participant.status = "DECLINED";
        participant.leftAt = new Date();
        emitParticipant(io, call, userId, "DECLINED");
      }
      const waiting = [...call.participants.values()].some((item) => item.status === "INVITED");
      if (!waiting && joinedParticipants(call).length <= 1) await finishCall(io, call.id, "DECLINED", userId);
      ack({ ok: true });
    } catch (error) {
      ack({ ok: false, error: callError(error) });
    }
  });

  socket.on("call:signal", (payload: { callId?: unknown; targetUserId?: unknown; type?: unknown; data?: unknown }, acknowledge?: Ack) => {
    const ack = safeAck(acknowledge);
    try {
      const call = requireParticipantCall(payload?.callId, userId);
      const targetUserId = safeId(payload?.targetUserId, "target user");
      const type = String(payload?.type || "").toLowerCase();
      if (!new Set(["offer", "answer", "ice"]).has(type)) throw new Error("Unsupported call signal.");
      if (call.participants.get(userId)?.status !== "JOINED" || call.participants.get(targetUserId)?.status !== "JOINED") throw new Error("Call signaling is limited to joined participants.");
      const serialized = JSON.stringify(payload?.data ?? null);
      if (serialized.length > (type === "ice" ? 16_000 : 250_000)) throw new Error("Call signal is too large.");
      io.to(`user:${targetUserId}`).emit("call:signal", { callId: call.id, fromUserId: userId, type, data: payload?.data ?? null });
      ack({ ok: true });
    } catch (error) {
      ack({ ok: false, error: callError(error) });
    }
  });

  socket.on("call:diagnostic", (payload: { callId?: unknown; event?: unknown; networkType?: unknown; relay?: unknown; candidatePair?: unknown; remoteUserId?: unknown }) => {
    try {
      const call = requireParticipantCall(payload?.callId, userId);
      const event = String(payload?.event || "").trim().toUpperCase().slice(0, 64);
      if (!/^[A-Z0-9_]+$/.test(event)) return;
      const metadata = {
        conversationId: call.conversationId,
        networkType: String(payload?.networkType || "unknown").slice(0, 40),
        relay: typeof payload?.relay === "boolean" ? payload.relay : null,
        candidatePair: String(payload?.candidatePair || "").slice(0, 40) || null,
        remoteUserId: String(payload?.remoteUserId || "").slice(0, 80) || null,
      };
      void audit({ actorUserId: userId, action: `CHAT_CALL_${event}`, entityType: "CALL", entityId: call.id, detail: `Call diagnostic: ${event.toLowerCase().replaceAll("_", " ")}.`, metadata }).catch(() => undefined);
    } catch {
      // Diagnostics are best effort and must never interrupt active media.
    }
  });

  socket.on("call:leave", async (payload: { callId?: unknown; reason?: unknown }, acknowledge?: Ack) => {
    const ack = safeAck(acknowledge);
    try {
      const call = requireParticipantCall(payload?.callId, userId);
      const participant = call.participants.get(userId)!;
      const wasStarted = Boolean(call.startedAt);
      if (participant.status === "JOINED" || participant.status === "INVITED") {
        participant.status = "LEFT";
        participant.leftAt = new Date();
        emitParticipant(io, call, userId, "LEFT");
      }
      const waiting = [...call.participants.values()].some((item) => item.status === "INVITED");
      const joinedCount = joinedParticipants(call).length;
      if (call.conversationType === "DIRECT" || joinedCount === 0 || (!waiting && joinedCount <= 1)) {
        const clientReason = String(payload?.reason || "user-left").trim().slice(0, 80);
        await finishCall(io, call.id, wasStarted ? "COMPLETED" : "CANCELLED", `${userId}:${clientReason}`);
      }
      ack({ ok: true });
    } catch (error) {
      ack({ ok: false, error: callError(error) });
    }
  });

  socket.on("call:resume", (_payload: unknown, acknowledge?: Ack) => {
    const active = [...calls.values()].find((call) => {
      const participant = call.participants.get(userId);
      return participant?.status === "INVITED" || participant?.status === "JOINED";
    });
    safeAck(acknowledge)({ ok: true, call: active ? presentCall(active) : null });
  });
}

export function handleCallDisconnect(io: SocketIOServer, userId: string, isStillOnline: () => boolean): void {
  const timer = setTimeout(() => {
    if (isStillOnline()) return;
    for (const call of calls.values()) {
      const participant = call.participants.get(userId);
      if (participant?.status !== "JOINED") continue;
      participant.status = "LEFT";
      participant.leftAt = new Date();
      emitParticipant(io, call, userId, "LEFT");
      const waiting = [...call.participants.values()].some((item) => item.status === "INVITED");
      const joinedCount = joinedParticipants(call).length;
      if (call.conversationType === "DIRECT" || joinedCount === 0 || (!waiting && joinedCount <= 1)) {
        void finishCall(io, call.id, call.startedAt ? "COMPLETED" : "CANCELLED", "network-disconnect");
      }
    }
  }, DISCONNECT_GRACE_MS);
  timer.unref?.();
}

async function expireInvitations(io: SocketIOServer, callId: string): Promise<void> {
  const call = calls.get(callId);
  if (!call || call.ending) return;
  for (const participant of call.participants.values()) {
    if (participant.status !== "INVITED") continue;
    participant.status = "MISSED";
    participant.leftAt = new Date();
    emitParticipant(io, call, participant.userId, "MISSED");
  }
  if (joinedParticipants(call).length <= 1) await finishCall(io, call.id, "MISSED", "ring-timeout");
}

async function finishCall(io: SocketIOServer, callId: string, outcome: CallOutcome, endedBy: string): Promise<void> {
  const call = calls.get(callId);
  if (!call || call.ending) return;
  call.ending = true;
  clearTimeout(call.ringTimer);
  clearTimeout(call.maxTimer);
  clearTimeout(call.alertTimer);
  const endedAt = new Date();
  const durationSeconds = call.startedAt ? Math.max(0, Math.round((endedAt.getTime() - call.startedAt.getTime()) / 1000)) : 0;
  const answeredParticipantIds = [...call.participants.values()].filter((item) => item.joinedAt).map((item) => item.userId);
  const participantIds = [...call.participants.keys()];
  calls.delete(call.id);
  callByConversation.delete(call.conversationId);
  const endReason = endedBy === "ring-timeout" ? "NO_ANSWER"
    : endedBy === "network-disconnect" ? "NETWORK_DISCONNECTED"
      : endedBy === "system-time-limit" ? "TIME_LIMIT"
        : endedBy.includes(":") ? endedBy.split(":").slice(1).join(":").toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 80)
          : "USER_ENDED";
  const event = { callId: call.id, conversationId: call.conversationId, outcome, endReason, durationSeconds, endedAt: endedAt.toISOString(), endedBy };
  for (const id of participantIds) io.to(`user:${id}`).emit("call:ended", event);
  // A closed app has no live connection: this stops its ringtone.
  const stillRinging = participantIds.filter((id) => id !== call.createdBy && !call.participants.get(id)?.joinedAt);
  if (stillRinging.length) {
    void sendSilentPushToUsers(stillRinging, { type: "CHAT_CALL_ENDED", callId: call.id, outcome }, { ttlSeconds: Math.ceil(RING_TIMEOUT_MS / 1000), ringsBySilentPush: true }).catch(() => undefined);
  }

  try {
    const messageId = randomUUID();
    const text = outcome === "COMPLETED"
      ? `Voice call · ${formatDuration(durationSeconds)}`
      : outcome === "MISSED" ? "Missed voice call" : outcome === "DECLINED" ? "Voice call declined" : "Voice call cancelled";
    const message = await Message.create({
      id: messageId,
      conversationId: call.conversationId,
      senderId: call.createdBy,
      kind: "CALL",
      text,
      replyToMessageId: null,
      forwardedFromMessageId: null,
      clientMutationId: null,
      attachmentIds: [],
      location: null,
      call: { callId: call.id, status: outcome, endReason, durationSeconds, participantIds, answeredParticipantIds, startedAt: call.startedAt, endedAt },
      editedAt: null,
      deletedAt: null,
      createdAt: endedAt,
    });
    await Conversation.updateOne({ id: call.conversationId, isActive: true }, { $set: { lastMessageAt: endedAt } });
    const sender = call.profiles.find((profile) => profile.id === call.createdBy) || null;
    const payload = { ...message.toObject(), sender, attachments: [] };
    io.to(`conversation:${call.conversationId}`).emit("message:new", payload);
    for (const id of participantIds) io.to(`user:${id}`).emit("conversation:updated", { conversationId: call.conversationId, action: "CALL_ENDED", lastMessage: payload });
    await audit({ actorUserId: call.createdBy, action: "CHAT_CALL_ENDED", entityType: "CALL", entityId: call.id, detail: `${outcome} audio call; duration ${durationSeconds} seconds.`, metadata: { conversationId: call.conversationId, participantIds, answeredParticipantIds, endedBy, endReason } });
  } catch {
    // Signaling cleanup must not be rolled back when durable call-history logging fails.
  }
}

const remainingRingSeconds = (call: ActiveCall) =>
  Math.max(1, Math.ceil((call.createdAt.getTime() + RING_TIMEOUT_MS - Date.now()) / 1000));

function callAlertData(call: ActiveCall) {
  return {
    type: "CHAT_CALL_INCOMING",
    callId: call.id,
    conversationId: call.conversationId,
    conversationType: call.conversationType,
    createdBy: call.createdBy,
    callerName: profileName(call, call.createdBy),
    expiresAt: new Date(call.createdAt.getTime() + RING_TIMEOUT_MS).toISOString(),
  };
}

function plainCallAlert(call: ActiveCall) {
  return {
    title: `${profileName(call, call.createdBy)} is calling`,
    body: call.conversationType === "GROUP" ? `Incoming group audio call in ${call.conversationName || "your team chat"}.` : "Incoming Harrington audio call.",
    data: { ...callAlertData(call), actionUrl: `harrington-field://call/${call.id}`, entityType: "CALL", entityId: call.id },
    priority: "high" as const,
    // Versioned channel repairs devices where an earlier Android channel
    // was created without ringtone audio. Android channel sound settings
    // are immutable after first creation.
    channelId: "calls-v2",
    categoryId: "incoming-call",
    ttlSeconds: remainingRingSeconds(call),
  };
}

/** For a phone that should ring by itself but did not confirm it. */
function sendPlainAlert(callId: string): void {
  const call = calls.get(callId);
  if (!call || call.ending) return;
  const silent = [...call.participants.values()]
    .filter((item) => item.status === "INVITED" && !call.ringingUserIds.has(item.userId))
    .map((item) => item.userId);
  if (!silent.length) return;
  logger.info({ event: "call_plain_alert", callId, phones: silent.length }, "A called phone did not confirm ringing.");
  void sendPushToUsers(silent, plainCallAlert(call), { ringsBySilentPush: true }).catch(() => undefined);
}

function presentCall(call: ActiveCall) {
  return {
    id: call.id,
    conversationId: call.conversationId,
    conversationName: call.conversationName,
    conversationType: call.conversationType,
    createdBy: call.createdBy,
    createdAt: call.createdAt.toISOString(),
    startedAt: call.startedAt?.toISOString() || null,
    participants: [...call.participants.values()].map((participant) => ({
      userId: participant.userId,
      status: participant.status,
      joinedAt: participant.joinedAt?.toISOString() || null,
    })),
    profiles: call.profiles,
    maxParticipants: MAX_PARTICIPANTS,
    mediaSecurity: "DTLS-SRTP",
  };
}

function joinedParticipants(call: ActiveCall): string[] {
  return [...call.participants.values()].filter((item) => item.status === "JOINED").map((item) => item.userId);
}

function emitParticipant(io: SocketIOServer, call: ActiveCall, userId: string, status: ParticipantStatus): void {
  for (const id of call.participants.keys()) io.to(`user:${id}`).emit("call:participant", { callId: call.id, userId, status });
}

function requireParticipantCall(callIdValue: unknown, userId: string): ActiveCall {
  const callId = safeId(callIdValue, "call");
  const call = calls.get(callId);
  if (!call || !call.participants.has(userId) || call.ending) throw new Error("This call is no longer available.");
  return call;
}

function requireSocketPermission(socket: Socket, permission: string): void {
  const permissions = Array.isArray(socket.data.permissions) ? socket.data.permissions.map(String) : [];
  if (!permissions.includes(permission)) throw new Error("Your role does not allow audio calls.");
}

async function requireActiveSession(socket: Socket, userId: string): Promise<void> {
  if (!requiresActiveMobileChatSession(String(socket.data.platform || ""), String(socket.data.role || ""))) return;
  if (!(await AttendanceSession.exists({ employeeId: userId, status: "OPEN" }))) {
    throw new Error("Check in from Harrington Field before starting or accepting a call.");
  }
}

function safeId(value: unknown, label: string): string {
  const id = String(value || "").trim();
  if (!id || id.length > 100 || !/^[a-zA-Z0-9:_-]+$/.test(id)) throw new Error(`A valid ${label} is required.`);
  return id;
}

function safeAck(value: Ack | undefined): Ack {
  return typeof value === "function" ? value : () => undefined;
}

function callError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : "";
  return message && message.length <= 180 ? message : "The call could not be completed.";
}

function profileName(call: ActiveCall, userId: string): string {
  return call.profiles.find((profile) => profile.id === userId)?.name || "A colleague";
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
