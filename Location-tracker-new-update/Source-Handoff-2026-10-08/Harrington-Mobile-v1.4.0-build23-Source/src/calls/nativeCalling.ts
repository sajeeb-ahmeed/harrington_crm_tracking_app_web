import { PermissionsAndroid, Platform } from "react-native";
import RNCallKeep from "react-native-callkeep";
import DeviceAudioModule from "../../modules/device-audio";

/**
 * Tells Android that a Harrington call is in progress. It keeps the microphone
 * open when the screen turns off (Android mutes an app without this service),
 * keeps a ringing app awake, and lets the phone hold or end the call when a
 * normal phone call comes in.
 *
 * The app shows its own call screen, so the account is "self managed" and needs
 * no switch in the phone's calling settings. It does need Android's "make and
 * manage phone calls" permission: without it the library closes the whole app
 * the moment a call starts, so nothing here runs before that is granted. A call
 * works without it too, but only while the screen is on.
 */
const PHONE_PERMISSION = PermissionsAndroid.PERMISSIONS.READ_PHONE_NUMBERS;

/**
 * Up to app version 1.5.7 the library ends the whole app when it is closed after
 * a call, and Android then brings location tracking back only hours later.
 * Tracking comes first, so those versions never announce a call. 1.5.8 installs
 * a corrected library together with the ear sensor, which tells them apart.
 */
const closingIsSafe = typeof DeviceAudioModule.setProximityScreenOff === "function";

/** Clears what an earlier update stored, or closing the app would keep ending tracking. */
if (Platform.OS === "android" && !closingIsSafe) {
  try {
    RNCallKeep.setSettings({
      ios: { appName: "Harrington Field" },
      android: { alertTitle: "", alertDescription: "", cancelButton: "", okButton: "", additionalPermissions: [] },
    });
  } catch { /* nothing was stored */ }
}

/**
 * A phone that took a call with an earlier update is still in Android's list of
 * calling apps. While it also holds the Phone permission, closing the app ends
 * tracking, and only the employee can switch that permission off.
 */
export async function closingStopsTracking(): Promise<boolean> {
  if (Platform.OS !== "android" || closingIsSafe) return false;
  return RNCallKeep.hasPhoneAccount().catch(() => false);
}

async function sessionsAllowed(): Promise<boolean> {
  if (Platform.OS !== "android" || Number(Platform.Version) < 26 || !closingIsSafe) return false;
  return PermissionsAndroid.check(PHONE_PERMISSION).catch(() => false);
}

/** Asks once in the course of a call; Android itself stops asking after a refusal. */
export async function requestCallSessions(): Promise<void> {
  if (Platform.OS !== "android" || Number(Platform.Version) < 26 || !closingIsSafe) return;
  if (await sessionsAllowed()) return;
  await PermissionsAndroid.request(PHONE_PERMISSION).catch(() => undefined);
}

let configured = false;
const sessions = new Set<string>();
/** Calls that should have a session, including those still waiting for the permission check. */
const wanted = new Set<string>();

function configure(): boolean {
  if (Platform.OS !== "android") return false;
  if (configured) return true;
  try {
    void RNCallKeep.setup({
      ios: { appName: "Harrington Field", supportsVideo: false, includesCallsInRecents: false },
      android: {
        selfManaged: true,
        alertTitle: "Harrington calls",
        alertDescription: "Harrington Field uses its own call screen.",
        cancelButton: "Not now",
        okButton: "Continue",
        additionalPermissions: [],
        foregroundService: {
          channelId: "harrington-active-call",
          channelName: "Active Harrington calls",
          notificationTitle: "Harrington audio call in progress",
          notificationIcon: "ic_launcher",
        },
      },
    }).catch(() => undefined);
    RNCallKeep.setAvailable(true);
    RNCallKeep.canMakeMultipleCalls(false);
    configured = true;
  } catch {
    configured = false;
  }
  return configured;
}

async function begin(callId: string, announce: () => void): Promise<void> {
  if (!callId || wanted.has(callId)) return;
  wanted.add(callId);
  if (!(await sessionsAllowed()) || !wanted.has(callId) || !configure()) {
    if (!sessions.has(callId)) wanted.delete(callId);
    return;
  }
  try {
    announce();
    sessions.add(callId);
  } catch {
    // The call itself does not depend on Android's call list.
    wanted.delete(callId);
  }
}

/** Call only while the app is on screen: Android refuses the microphone service otherwise. */
export function beginCallSession(callId: string, name: string): Promise<void> {
  return begin(callId, () => RNCallKeep.startCall(callId, "Harrington Field", name, "generic", false));
}

/**
 * While a closed app rings, Android would freeze it after a few seconds and the
 * ringtone could no longer be stopped. An announced call keeps it running.
 */
export function beginRingingSession(callId: string, name: string): Promise<void> {
  return begin(callId, () => RNCallKeep.displayIncomingCall(callId, "Harrington Field", name, "generic", false));
}

export function markCallSessionActive(callId: string): void {
  if (!sessions.has(callId)) return;
  try { RNCallKeep.setCurrentCallActive(callId); } catch { /* best effort */ }
}

export function routeCallSession(callId: string, speaker: boolean): void {
  if (!sessions.has(callId)) return;
  try { void RNCallKeep.toggleAudioRouteSpeaker(callId, speaker); } catch { /* best effort */ }
}

export function endCallSession(callId: string): void {
  wanted.delete(callId);
  if (!sessions.delete(callId)) return;
  try {
    // 2 is "ended by the other side" in react-native-callkeep's own list.
    RNCallKeep.reportEndCallWithUUID(callId, 2);
  } catch { /* best effort */ }
}

/** The phone ended our call itself, for example to answer a normal phone call. */
export function subscribeCallSessionEnd(onEnd: (callId: string) => void): () => void {
  if (Platform.OS !== "android") return () => undefined;
  const end = ({ callUUID }: { callUUID: string }) => {
    wanted.delete(callUUID);
    if (sessions.delete(callUUID)) onEnd(callUUID);
  };
  RNCallKeep.addEventListener("endCall", end);
  return () => { RNCallKeep.removeEventListener("endCall"); };
}
