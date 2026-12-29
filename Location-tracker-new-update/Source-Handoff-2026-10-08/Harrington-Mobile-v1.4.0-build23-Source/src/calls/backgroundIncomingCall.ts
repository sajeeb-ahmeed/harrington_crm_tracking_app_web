import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import type { Socket } from "socket.io-client";
import { Session } from "../auth/session";
import { acquireChatSocket, releaseChatSocket, waitForChatSocketConnection } from "../chat/realtime";
import { wakeTrackingFromPush } from "../tracking/service";
import {
  DECLINE_CALL_ACTION,
  hideCallAlert,
  type IncomingCallAlert,
  readIncomingCall,
  removeCallAlerts,
  showCallAlert,
  showMissedCall,
  startRingtone,
  stopRingtone,
} from "./incomingAlert";
import { beginRingingSession, endCallSession } from "./nativeCalling";
import type { CallAck } from "./types";

const TASK_NAME = "harrington-incoming-call-push-v1";
const RINGTONE_OWNER = "background";

type RingResult = "answered" | "declined" | "missed" | "opened";
const ringing = new Map<string, (result: RingResult) => void>();
const onScreen = () => AppState.currentState === "active";

async function withSocket<T>(work: (socket: Socket, userId: string) => Promise<T>): Promise<T | null> {
  const account = await Session.getAccount();
  if (!account?.id) return null;
  const socket = acquireChatSocket(account.id);
  try {
    await waitForChatSocketConnection(socket);
    return await work(socket, account.id);
  } finally {
    releaseChatSocket();
  }
}

/** Follows the call on the server so the phone stops ringing the moment it is over. */
async function followCall(alert: IncomingCallAlert, finish: (result: RingResult) => void, finished: Promise<RingResult>) {
  await withSocket(async (socket, userId) => {
    const onEnded = (payload: { callId?: string; outcome?: string }) => {
      if (payload?.callId === alert.callId) finish(payload.outcome === "DECLINED" ? "declined" : "missed");
    };
    const onJoined = (payload: { callId?: string; joinedUserIds?: string[] }) => {
      if (payload?.callId === alert.callId && payload.joinedUserIds?.includes(userId)) finish("answered");
    };
    const ask = async () => {
      const response = await socket.timeout(8_000).emitWithAck("call:resume", {}) as CallAck;
      const own = response?.call?.id === alert.callId
        ? response.call.participants.find((participant) => participant.userId === userId)
        : undefined;
      if (own?.status === "JOINED") finish("answered");
      else if (own?.status !== "INVITED") finish("missed");
      else {
        socket.emit("call:ringing", { callId: alert.callId });
        socket.emit("call:diagnostic", { callId: alert.callId, event: "RINGING_BACKGROUND" });
      }
    };
    socket.on("call:ended", onEnded);
    socket.on("call:participant-joined", onJoined);
    try {
      await ask().catch(() => undefined);
      await finished;
    } finally {
      socket.off("call:ended", onEnded);
      socket.off("call:participant-joined", onJoined);
    }
  });
}

async function ringInBackground(alert: IncomingCallAlert): Promise<void> {
  if (ringing.has(alert.callId)) return;
  let finish: (result: RingResult) => void = () => undefined;
  const finished = new Promise<RingResult>((resolve) => { finish = resolve; });
  ringing.set(alert.callId, finish);
  // Opening the app hands the call to its call screen, which rings by itself.
  const appState = AppState.addEventListener("change", (state) => { if (state === "active") finish("opened"); });
  void beginRingingSession(alert.callId, alert.callerName);
  // The push is dropped by Google once the call is over, and phone clocks can
  // be wrong, so the ringing time counts from its arrival.
  startRingtone(RINGTONE_OWNER, () => finish("missed"));
  void showCallAlert(alert);
  void followCall(alert, finish, finished).catch(() => undefined);
  const result = await finished;
  appState.remove();
  ringing.delete(alert.callId);
  stopRingtone(RINGTONE_OWNER);
  endCallSession(alert.callId);
  await hideCallAlert(alert.callId);
  if (result === "missed") await showMissedCall(alert);
}

async function declineInBackground(alert: IncomingCallAlert): Promise<void> {
  ringing.get(alert.callId)?.("declined");
  await hideCallAlert(alert.callId);
  await withSocket((socket) => socket.timeout(10_000).emitWithAck("call:decline", { callId: alert.callId })).catch(() => undefined);
}

function pushData(data: Notifications.NotificationTaskPayload): Record<string, unknown> {
  const raw = "data" in data ? data.data : undefined;
  let payload: Record<string, unknown> = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  if (typeof raw?.dataString === "string") {
    try { payload = { ...payload, ...JSON.parse(raw.dataString) as Record<string, unknown> }; } catch { /* keep raw payload */ }
  }
  return payload;
}

if (!TaskManager.isTaskDefined(TASK_NAME)) {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK_NAME, async ({ data, error }) => {
    const { Failed, NewData, NoData } = Notifications.BackgroundNotificationTaskResult;
    if (error || Platform.OS !== "android") return Failed;
    if ("actionIdentifier" in data) {
      // Answer opens the app, and the call screen takes it from there.
      const alert = readIncomingCall(data.notification.request.content.data);
      if (!alert || data.actionIdentifier !== DECLINE_CALL_ACTION) return NoData;
      await declineInBackground(alert);
      return NewData;
    }
    const payload = pushData(data);
    if (payload.type === "TRACKING_WAKE") {
      // The server heard nothing from this checked-in phone for a few minutes.
      await wakeTrackingFromPush();
      return NewData;
    }
    if (payload.type === "CHAT_CALL_ENDED") {
      const callId = String(payload.callId || "");
      ringing.get(callId)?.(payload.outcome === "DECLINED" ? "declined" : "missed");
      // The call screen may have left the screen while it rang, and have lost its connection.
      if (!ringing.size && !onScreen()) stopRingtone();
      await removeCallAlerts(callId);
      return NewData;
    }
    const alert = readIncomingCall(payload);
    // With the app on screen its own call screen rings.
    if (!alert || onScreen()) return NoData;
    // Signed out since the push address was registered: nobody here can answer.
    if (!(await Session.getAccount())) return NoData;
    await ringInBackground(alert);
    return NewData;
  });
}

export async function registerIncomingCallBackgroundTask(): Promise<void> {
  if (Platform.OS !== "android") return;
  if (await TaskManager.isTaskRegisteredAsync(TASK_NAME)) return;
  await Notifications.registerTaskAsync(TASK_NAME);
}
