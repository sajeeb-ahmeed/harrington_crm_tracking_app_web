import { Platform } from "react-native";
import RNCallKeep from "react-native-callkeep";
import type { CallSnapshot } from "./types";

type NativeCallActions = {
  answer: (callId: string) => void;
  end: (callId: string) => void;
};

let configured = false;
let configuring: Promise<boolean> | null = null;

export async function configureNativeCalling(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  if (configured) return true;
  if (configuring) return configuring;
  configuring = RNCallKeep.setup({
    ios: { appName: "Harrington Field", supportsVideo: false, includesCallsInRecents: false },
    android: {
      alertTitle: "Enable Harrington calls",
      alertDescription: "Allow Harrington Field to show work calls on the lock screen.",
      cancelButton: "Not now",
      okButton: "Continue",
      additionalPermissions: [],
      foregroundService: {
        channelId: "harrington-active-call",
        channelName: "Active Harrington calls",
        notificationTitle: "Harrington audio call in progress",
        notificationIcon: "mipmap/ic_launcher",
      },
    },
  }).then(() => {
    RNCallKeep.setAvailable(true);
    RNCallKeep.canMakeMultipleCalls(false);
    configured = true;
    return true;
  }).catch(() => false).finally(() => { configuring = null; });
  return configuring;
}

export function nativeCallerName(call: CallSnapshot): string {
  const caller = call.profiles.find((profile) => profile.id === call.createdBy);
  return call.conversationType === "GROUP"
    ? call.conversationName || "Harrington group call"
    : caller?.name || "Harrington colleague";
}

export async function showNativeIncomingCall(call: CallSnapshot): Promise<boolean> {
  if (!(await configureNativeCalling())) return false;
  RNCallKeep.displayIncomingCall(
    call.id,
    call.conversationType === "GROUP" ? "Harrington group" : "Harrington Field",
    nativeCallerName(call),
    "generic",
    false,
    { conversationId: call.conversationId, conversationType: call.conversationType },
  );
  return true;
}

export async function showNativeIncomingCallFromPush(input: {
  callId: string;
  callerName?: string;
  conversationId?: string;
  conversationType?: string;
}): Promise<boolean> {
  if (!input.callId || !(await configureNativeCalling())) return false;
  RNCallKeep.displayIncomingCall(
    input.callId,
    input.conversationType === "GROUP" ? "Harrington group" : "Harrington Field",
    input.callerName || "Harrington colleague",
    "generic",
    false,
    { conversationId: input.conversationId || "", conversationType: input.conversationType || "DIRECT" },
  );
  return true;
}

export async function showNativeOutgoingCall(call: CallSnapshot): Promise<void> {
  if (!(await configureNativeCalling())) return;
  RNCallKeep.startCall(call.id, "Harrington Field", nativeCallerName(call), "generic", false);
}

export function markNativeCallActive(callId: string): void {
  if (Platform.OS === "android" && callId) RNCallKeep.setCurrentCallActive(callId);
}

export function finishNativeCall(callId: string, reason: "remote" | "failed" | "missed" | "declined" = "remote"): void {
  if (Platform.OS !== "android" || !callId) return;
  // Android ConnectionService DisconnectCause-compatible values used by
  // react-native-callkeep: FAILED=1, REMOTE=2, UNANSWERED=3,
  // ANSWERED_ELSEWHERE=4, DECLINED_ELSEWHERE=5.
  const nativeReason = reason === "failed" ? 1
    : reason === "missed" ? 3
      : reason === "declined" ? 5
        : 2;
  RNCallKeep.reportEndCallWithUUID(callId, nativeReason);
}

export function subscribeNativeCallActions(actions: NativeCallActions): () => void {
  if (Platform.OS !== "android") return () => undefined;
  const answer = ({ callUUID }: { callUUID: string }) => {
    RNCallKeep.backToForeground();
    actions.answer(callUUID);
  };
  const end = ({ callUUID }: { callUUID: string }) => actions.end(callUUID);
  const initial = (events: Array<{ name: string; data: { callUUID?: string } }>) => {
    for (const event of events || []) {
      const id = String(event.data?.callUUID || "");
      if (!id) continue;
      if (event.name === "RNCallKeepPerformAnswerCallAction") actions.answer(id);
      if (event.name === "RNCallKeepPerformEndCallAction") actions.end(id);
    }
    RNCallKeep.clearInitialEvents();
  };
  RNCallKeep.addEventListener("answerCall", answer);
  RNCallKeep.addEventListener("endCall", end);
  RNCallKeep.addEventListener("didLoadWithEvents", initial as never);
  return () => {
    RNCallKeep.removeEventListener("answerCall");
    RNCallKeep.removeEventListener("endCall");
    RNCallKeep.removeEventListener("didLoadWithEvents");
  };
}
