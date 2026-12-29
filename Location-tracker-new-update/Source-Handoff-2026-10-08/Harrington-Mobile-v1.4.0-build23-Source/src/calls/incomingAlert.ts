import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import DeviceAudioModule from "../../modules/device-audio";
import { playLoop } from "./loopingSound";

/** What a call push carries. The server puts the same fields in every call message. */
export type IncomingCallAlert = {
  callId: string;
  callerName: string;
  createdBy: string;
  conversationId: string;
  conversationType: "DIRECT" | "GROUP";
  expiresAt: number;
};

export const ANSWER_CALL_ACTION = "ANSWER_CALL";
export const DECLINE_CALL_ACTION = "DECLINE_CALL";
export const RINGING_CALL_CATEGORY = "ringing-call";
export const RINGING_CALL_CHANNEL = "calls-ringing-v1";
const MISSED_CALL_CHANNEL = "operations";

export const RING_FOR_MS = 45_000;
// Android folds the pop-up away after about five seconds; refreshing it before
// that keeps Answer and Decline in front of the person while the phone rings.
const POP_UP_EVERY_MS = 3_500;
// Some ringtones play once. Starting the tone again keeps the phone ringing.
const RINGTONE_EVERY_MS = 25_000;

const text = (value: unknown, fallback = "") => String(value ?? "").trim().slice(0, 160) || fallback;

export function readIncomingCall(data: unknown, now = Date.now()): IncomingCallAlert | null {
  if (!data || typeof data !== "object") return null;
  const raw = data as Record<string, unknown>;
  const callId = text(raw.callId) || text(raw.entityId);
  if (raw.type !== "CHAT_CALL_INCOMING" || !callId) return null;
  const expiresAt = Date.parse(text(raw.expiresAt));
  return {
    callId,
    callerName: text(raw.callerName, "Harrington colleague"),
    createdBy: text(raw.createdBy),
    conversationId: text(raw.conversationId),
    conversationType: raw.conversationType === "GROUP" ? "GROUP" : "DIRECT",
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : now + RING_FOR_MS,
  };
}

let ringtoneOwner = "";
let stopClock: (() => void) | null = null;

/**
 * The phone's own ringtone; the phone's silent and vibrate switches still
 * apply. A soundless loop next to it is the clock: Android freezes JavaScript
 * timers in the background, and a phone that lost its connection must still
 * stop ringing by itself.
 */
export function startRingtone(owner: string, onTimeUp?: () => void): void {
  stopRingtone();
  ringtoneOwner = owner;
  DeviceAudioModule.startRingtone();
  const startedAt = Date.now();
  let toneAt = startedAt;
  stopClock = playLoop({
    volume: 0,
    onProgress: () => {
      const now = Date.now();
      if (now - startedAt >= RING_FOR_MS) {
        stopRingtone();
        onTimeUp?.();
        return;
      }
      if (now - toneAt >= RINGTONE_EVERY_MS) {
        toneAt = now;
        DeviceAudioModule.startRingtone();
      }
      repeatCallAlerts(now);
    },
  });
}

/** Only the part of the app that started the tone may stop it, so a hand-over never goes silent. */
export function stopRingtone(owner?: string): void {
  if (owner && owner !== ringtoneOwner) return;
  stopClock?.();
  stopClock = null;
  ringtoneOwner = "";
  DeviceAudioModule.stopRingtone();
}

const alertId = (callId: string) => `harrington-call-${callId}`;

export async function prepareCallAlerts(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(RINGING_CALL_CHANNEL, {
    name: "Ringing Harrington calls",
    description: "Shows Answer and Decline while a colleague is calling.",
    importance: Notifications.AndroidImportance.MAX,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    // The ringtone itself is played by the app until the call is answered.
    sound: null,
    enableVibrate: true,
    vibrationPattern: [0, 600, 400, 600, 400, 600],
    lightColor: "#D8B26A",
  });
  await Notifications.setNotificationCategoryAsync(RINGING_CALL_CATEGORY, [
    { identifier: DECLINE_CALL_ACTION, buttonTitle: "Decline", options: { opensAppToForeground: false, isDestructive: true } },
    { identifier: ANSWER_CALL_ACTION, buttonTitle: "Answer", options: { opensAppToForeground: true } },
  ]);
}

const showing = new Map<string, { alert: IncomingCallAlert; shownAt: number }>();

function present(alert: IncomingCallAlert): Promise<void> {
  return Notifications.scheduleNotificationAsync({
    identifier: alertId(alert.callId),
    content: {
      title: alert.callerName,
      body: alert.conversationType === "GROUP" ? "Incoming Harrington group call" : "Incoming Harrington call",
      categoryIdentifier: RINGING_CALL_CATEGORY,
      data: { type: "CHAT_CALL_INCOMING", ...alert, expiresAt: new Date(alert.expiresAt).toISOString() },
      priority: Notifications.AndroidNotificationPriority.MAX,
      sticky: true,
      color: "#0E5B43",
    },
    trigger: { channelId: RINGING_CALL_CHANNEL },
  }).then(() => {
    // The call ended while Android was still putting the alert up.
    if (!showing.has(alert.callId)) return Notifications.dismissNotificationAsync(alertId(alert.callId));
  });
}

/** Refreshed in place: a pop-up that is removed and shown again swallows taps in between. */
function repeatCallAlerts(now: number): void {
  for (const item of showing.values()) {
    if (now - item.shownAt < POP_UP_EVERY_MS) continue;
    item.shownAt = now;
    void present(item.alert).catch(() => undefined);
  }
}

/** Pops the call up over whatever is on the screen, with Answer and Decline, while the phone rings. */
export async function showCallAlert(alert: IncomingCallAlert): Promise<void> {
  if (showing.has(alert.callId)) return;
  showing.set(alert.callId, { alert, shownAt: Date.now() });
  try {
    await prepareCallAlerts();
    await present(alert);
  } catch {
    // Notifications are switched off. The ringtone still plays.
  }
}

export async function hideCallAlert(callId: string): Promise<void> {
  showing.delete(callId);
  await Notifications.dismissNotificationAsync(alertId(callId)).catch(() => undefined);
  await removeCallAlerts(callId);
}

/**
 * The plain notification the server sends when a phone did not confirm ringing.
 * Google's own code shows it, without the call's data, so only its wording tells.
 */
const isPlainCall = ({ title, body }: { title: string | null; body: string | null }) =>
  / is calling$/.test(title ?? "") && /^Incoming (Harrington|group) audio call/.test(body ?? "");

async function dismissCalls(over: (alert: IncomingCallAlert | null, shownAt: number) => boolean): Promise<void> {
  const shown = await Notifications.getPresentedNotificationsAsync().catch(() => []);
  await Promise.all(shown.map((item) => {
    const alert = readIncomingCall(item.request.content.data);
    if (!alert && !isPlainCall(item.request.content)) return undefined;
    if (!over(alert, item.date)) return undefined;
    return Notifications.dismissNotificationAsync(item.request.identifier).catch(() => undefined);
  }));
}

/** Removes a pop-up left behind when Android stopped the app in the middle of a call. */
export const clearOldCallAlerts = () => dismissCalls((alert, shownAt) => alert
  ? !showing.has(alert.callId) && alert.expiresAt <= Date.now()
  : Date.now() - shownAt > RING_FOR_MS);

/** A plain notification has no call number. A phone rings for one call at a time, so it belongs to this one. */
export const removeCallAlerts = (callId: string) => dismissCalls((alert) => !alert || alert.callId === callId);

export async function showMissedCall(alert: IncomingCallAlert): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: `harrington-missed-${alert.callId}`,
    content: {
      title: "Missed call",
      body: `${alert.callerName} called you.`,
      data: { type: "CHAT_CALL_MISSED", conversationId: alert.conversationId },
      color: "#0E5B43",
    },
    trigger: { channelId: MISSED_CALL_CHANNEL },
  }).catch(() => undefined);
}
