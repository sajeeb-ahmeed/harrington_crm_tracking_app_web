import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert, AppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import * as Notifications from "expo-notifications";
import {
  mediaDevices,
  MediaStream,
  RTCPeerConnection,
  RTCSessionDescription,
  type RTCIceCandidate,
} from "react-native-webrtc";
import type { Socket } from "socket.io-client";
import DeviceAudioModule from "../../modules/device-audio";
import { apiJson, userFacingError } from "../api/client";
import { acquireChatSocket, releaseChatSocket, waitForChatSocketConnection } from "../chat/realtime";
import type { ChatConversation } from "../chat/types";
import { useAppStore } from "../state/store";
import type {
  CallAck,
  CallConfig,
  CallContextValue,
  CallParticipantStatus,
  CallPhase,
  CallSnapshot,
} from "./types";
import { DevicePreferences } from "../auth/session";
import { reconcileTracking } from "../tracking/service";
import { setUpdateCallActive } from "../updates/automaticUpdates";
import {
  ANSWER_CALL_ACTION,
  clearOldCallAlerts,
  DECLINE_CALL_ACTION,
  hideCallAlert,
  type IncomingCallAlert,
  readIncomingCall,
  showCallAlert,
  startRingtone,
  stopRingtone,
} from "./incomingAlert";
import {
  beginCallSession,
  endCallSession,
  markCallSessionActive,
  requestCallSessions,
  routeCallSession,
  subscribeCallSessionEnd,
} from "./nativeCalling";
import { CallScreen, OpeningCallScreen } from "./CallScreen";
import { screenOffAtEar } from "./earSensor";
import { keepScreenOn } from "./keepScreenOn";
import { startRingback, stopRingback } from "./ringback";

const CallContext = createContext<CallContextValue | null>(null);

type SignalPayload = {
  callId: string;
  fromUserId: string;
  type: "offer" | "answer" | "ice";
  data: unknown;
};
type JoinedPayload = { callId: string; joinedUserId: string; joinedUserIds: string[] };
/** A call opened from its notification, shown while the app is still connecting. */
type OpeningCall = { alert: IncomingCallAlert; message: string; finished: boolean };

const EMPTY_CONTEXT: Omit<CallContextValue, "startCall" | "acceptCall" | "declineCall" | "leaveCall" | "toggleMute" | "toggleSpeaker"> = {
  call: null,
  phase: "idle",
  muted: false,
  speaker: false,
  durationSeconds: 0,
  error: "",
};

const RINGTONE_OWNER = "call-screen";
const BUSY_PHASES: CallPhase[] = ["incoming", "ringing", "connecting", "active"];
// Off the screen, calls arrive as a push message. Keeping the live connection
// open there as well would only use the battery.
const BACKGROUND_GRACE_MS = 15_000;
const ENDED_SCREEN_MS = 1_800;
const OPENING_RESULT_MS = 3_500;

class CallReplacedError extends Error {}

async function emitCallAck(
  socket: Socket,
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 12_000,
): Promise<CallAck> {
  try {
    return await socket.timeout(timeoutMs).emitWithAck(event, payload) as CallAck;
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason || "");
    if (/timed?\s*out|timeout/i.test(message)) {
      throw new Error("The live calling service did not respond. Please try again shortly or contact an administrator.");
    }
    throw reason;
  }
}

const colleagueName = (call: CallSnapshot, accountId: string) =>
  call.profiles.find((profile) => profile.id !== accountId)?.name || "Harrington colleague";

function alertFromCall(call: CallSnapshot): IncomingCallAlert {
  return {
    callId: call.id,
    callerName: call.profiles.find((profile) => profile.id === call.createdBy)?.name || "Harrington colleague",
    createdBy: call.createdBy,
    conversationId: call.conversationId,
    conversationType: call.conversationType,
    expiresAt: Date.now() + 45_000,
  };
}

export function CallProvider({ children }: PropsWithChildren) {
  const authenticated = useAppStore((state) => state.authenticated);
  const account = useAppStore((state) => state.account);
  const accountId = account?.id || "";
  const checkedIn = useAppStore((state) => state.attendanceCheckedIn);
  const [call, setCall] = useState<CallSnapshot | null>(null);
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [opening, setOpening] = useState<OpeningCall | null>(null);
  const [remoteRinging, setRemoteRinging] = useState(false);
  const [appActive, setAppActive] = useState(() => AppState.currentState !== "background");
  const [online, setOnline] = useState(appActive);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [error, setError] = useState("");
  const socketRef = useRef<Socket | null>(null);
  const callRef = useRef<CallSnapshot | null>(null);
  const phaseRef = useRef<CallPhase>("idle");
  const speakerRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const mediaRef = useRef<Promise<MediaStream> | null>(null);
  // Goes up whenever the audio is released, so audio still being prepared for
  // a call that is already over is closed again instead of kept.
  const mediaRunRef = useRef(0);
  const peersRef = useRef(new Map<string, RTCPeerConnection>());
  const peerSetupRef = useRef(new Map<string, Promise<RTCPeerConnection>>());
  const pendingIceRef = useRef(new Map<string, unknown[]>());
  const signalQueueRef = useRef<Promise<void>>(Promise.resolve());
  const configRef = useRef<CallConfig | null>(null);
  const networkTypeRef = useRef("unknown");
  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = BUSY_PHASES.includes(phase) || (opening !== null && !opening.finished);

  // An app update never restarts the app during a call.
  useEffect(() => { setUpdateCallActive(busy); }, [busy]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (appActive || busy) {
      setOnline(true);
      return;
    }
    const timer = setTimeout(() => setOnline(false), BACKGROUND_GRACE_MS);
    return () => clearTimeout(timer);
  }, [appActive, busy]);

  const updateCall = useCallback((next: CallSnapshot | null) => {
    callRef.current = next;
    setCall(next);
  }, []);
  const updatePhase = useCallback((next: CallPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const closePeer = useCallback((userId: string) => {
    peersRef.current.get(userId)?.close();
    peersRef.current.delete(userId);
    peerSetupRef.current.delete(userId);
    pendingIceRef.current.delete(userId);
  }, []);

  const releaseMedia = useCallback(() => {
    mediaRunRef.current += 1;
    mediaRef.current = null;
    for (const peer of peersRef.current.values()) peer.close();
    peersRef.current.clear();
    peerSetupRef.current.clear();
    pendingIceRef.current.clear();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current?.release(false);
    localStreamRef.current = null;
    stopRingtone(RINGTONE_OWNER);
    stopRingback();
    DeviceAudioModule.endAudioCall();
    speakerRef.current = false;
    setMuted(false);
    setSpeaker(false);
  }, []);

  const resetCall = useCallback(() => {
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    endTimerRef.current = null;
    const finished = callRef.current;
    if (finished) {
      endCallSession(finished.id);
      void hideCallAlert(finished.id);
    }
    releaseMedia();
    configRef.current = null;
    updateCall(null);
    updatePhase("idle");
    setRemoteRinging(false);
    setDurationSeconds(0);
    setError("");
  }, [releaseMedia, updateCall, updatePhase]);

  /** Shows how the call ended for a moment, then closes the call screen. */
  const endCall = useCallback((message: string) => {
    const finished = callRef.current;
    if (finished) {
      endCallSession(finished.id);
      void hideCallAlert(finished.id);
    }
    releaseMedia();
    updatePhase("ended");
    setError(message);
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    endTimerRef.current = setTimeout(resetCall, ENDED_SCREEN_MS);
  }, [releaseMedia, resetCall, updatePhase]);

  const requireCheckedIn = useCallback(() => {
    const role = String(account?.role || "").toUpperCase();
    if (["USER", "SALES_USER", "SALES_MANAGER"].includes(role) && !checkedIn) {
      throw new Error("Check in from Home before starting or accepting a call.");
    }
  }, [account?.role, checkedIn]);

  const callConfig = useCallback(async () => {
    if (!configRef.current) {
      const loaded = await apiJson<CallConfig>("/api/mobile/call-config");
      if (!loaded.relayReady) {
        throw new Error("Secure call relay is not ready. Ask an administrator to verify the TURN service before calling.");
      }
      configRef.current = loaded;
    }
    return configRef.current;
  }, []);

  const connectedSocket = useCallback(async () => {
    // Answering from a notification can start the app from nothing. Give the
    // sign-in time to open the live connection instead of failing the call.
    const deadline = Date.now() + 10_000;
    while (!socketRef.current && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const socket = socketRef.current;
    if (!socket) throw new Error("Live calling is reconnecting. Try again in a moment.");
    await waitForChatSocketConnection(socket);
    return socket;
  }, []);

  const ensureRealtimeReady = useCallback(async () => {
    try {
      const [health, socket] = await Promise.all([
        apiJson<{ ok: boolean }>("/api/realtime-health"),
        connectedSocket(),
      ]);
      if (!health.ok) throw new Error("Realtime health check failed.");
      return socket;
    } catch {
      throw new Error("Live calling service is unavailable. Please try again shortly or contact an administrator.");
    }
  }, [connectedSocket]);

  const prepareMedia = useCallback((): Promise<MediaStream> => {
    if (mediaRef.current) return mediaRef.current;
    const run = mediaRunRef.current;
    const preparing = (async () => {
      const microphone = await requestRecordingPermissionsAsync();
      if (!microphone.granted) throw new Error("Microphone permission is required for audio calls. Allow it in Android Settings and try again.");
      await callConfig();
      if (run !== mediaRunRef.current) throw new CallReplacedError("This call is already over.");
      DeviceAudioModule.beginAudioCall(false);
      const stream = await mediaDevices.getUserMedia({ audio: true, video: false });
      const verifiedMicrophone = await getRecordingPermissionsAsync();
      const live = stream.getAudioTracks().some((track) => track.readyState === "live");
      const over = run !== mediaRunRef.current;
      if (over || !verifiedMicrophone.granted || !live) {
        stream.getTracks().forEach((track) => track.stop());
        if (over) throw new CallReplacedError("This call is already over.");
        DeviceAudioModule.endAudioCall();
        throw new Error("Microphone permission is required for audio calls. Allow it in Android Settings and try again.");
      }
      localStreamRef.current = stream;
      return stream;
    })();
    mediaRef.current = preparing;
    preparing.catch(() => { if (mediaRef.current === preparing) mediaRef.current = null; });
    return preparing;
  }, [callConfig]);

  const sendSignal = useCallback(async (targetUserId: string, type: SignalPayload["type"], data: unknown) => {
    const active = callRef.current;
    const socket = socketRef.current;
    if (!active || !socket) return;
    await waitForChatSocketConnection(socket);
    const response = await emitCallAck(socket, "call:signal", {
      callId: active.id,
      targetUserId,
      type,
      data,
    });
    if (!response?.ok) throw new Error(response?.error || "Call signaling failed.");
  }, []);

  const reportCallDiagnostic = useCallback((event: string, detail: Record<string, unknown> = {}) => {
    const active = callRef.current;
    const socket = socketRef.current;
    if (!active || !socket?.connected) return;
    socket.emit("call:diagnostic", {
      callId: active.id,
      event,
      networkType: networkTypeRef.current,
      ...detail,
    });
  }, []);

  /** One connection per colleague, even when an offer and its network details arrive together. */
  const ensurePeer = useCallback((remoteUserId: string): Promise<RTCPeerConnection> => {
    const existing = peerSetupRef.current.get(remoteUserId);
    if (existing) return existing;
    const run = mediaRunRef.current;
    const setup = (async () => {
      const stream = await prepareMedia();
      const config = await callConfig();
      if (run !== mediaRunRef.current) throw new CallReplacedError("This call is already over.");
      const peer = new RTCPeerConnection({ iceServers: config.iceServers });
      for (const track of stream.getTracks()) peer.addTrack(track, stream);
      peer.onicecandidate = (event: { candidate: RTCIceCandidate | null }) => {
        if (event.candidate) void sendSignal(remoteUserId, "ice", event.candidate.toJSON()).catch(() => undefined);
      };
      peer.onconnectionstatechange = () => {
        if (peersRef.current.get(remoteUserId) !== peer) return;
        if (peer.connectionState === "connected") {
          updatePhase("active");
          setError("");
          if (callRef.current) {
            markCallSessionActive(callRef.current.id);
            if (speakerRef.current) routeCallSession(callRef.current.id, true);
          }
          void peer.getStats().then((stats) => {
            let relay = false;
            let candidatePair = "unknown";
            stats.forEach((report: { type?: string; state?: string; localCandidateId?: string; remoteCandidateId?: string; candidateType?: string }) => {
              if (report.type === "candidate-pair" && report.state === "succeeded") candidatePair = "selected";
              if ((report.type === "local-candidate" || report.type === "remote-candidate") && report.candidateType === "relay") relay = true;
            });
            reportCallDiagnostic("MEDIA_CONNECTED", { relay, candidatePair });
          }).catch(() => reportCallDiagnostic("MEDIA_CONNECTED"));
        }
        if (peer.connectionState === "failed") {
          reportCallDiagnostic("ICE_FAILED", { remoteUserId });
          peer.restartIce();
          if (accountId.localeCompare(remoteUserId) < 0) {
            void peer.createOffer({ iceRestart: true }).then(async (offer) => {
              await peer.setLocalDescription(offer);
              await sendSignal(remoteUserId, "offer", offer);
            }).catch(() => undefined);
          }
        }
      };
      peersRef.current.set(remoteUserId, peer);
      return peer;
    })();
    peerSetupRef.current.set(remoteUserId, setup);
    setup.catch(() => { if (peerSetupRef.current.get(remoteUserId) === setup) peerSetupRef.current.delete(remoteUserId); });
    return setup;
  }, [accountId, callConfig, prepareMedia, reportCallDiagnostic, sendSignal, updatePhase]);

  const offerTo = useCallback(async (remoteUserId: string) => {
    if (!accountId || remoteUserId === accountId) return;
    const peer = await ensurePeer(remoteUserId);
    if (peer.signalingState !== "stable") return;
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await sendSignal(remoteUserId, "offer", offer);
  }, [accountId, ensurePeer, sendSignal]);

  const showConnectionError = useCallback((reason: unknown, fallback: string) => {
    if (reason instanceof CallReplacedError || !callRef.current) return;
    setError(userFacingError(reason, fallback));
  }, []);

  const handleSignal = useCallback(async (payload: SignalPayload) => {
    const active = callRef.current;
    if (!active || payload.callId !== active.id || payload.fromUserId === accountId) return;
    try {
      const peer = await ensurePeer(payload.fromUserId);
      if (payload.type === "offer") {
        await peer.setRemoteDescription(new RTCSessionDescription(payload.data as { sdp: string; type: string | null }));
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        await sendSignal(payload.fromUserId, "answer", answer);
      } else if (payload.type === "answer") {
        await peer.setRemoteDescription(new RTCSessionDescription(payload.data as { sdp: string; type: string | null }));
      } else if (peer.remoteDescription) {
        await peer.addIceCandidate(payload.data as RTCIceCandidate);
      } else {
        const queue = pendingIceRef.current.get(payload.fromUserId) || [];
        queue.push(payload.data);
        pendingIceRef.current.set(payload.fromUserId, queue);
        return;
      }
      if (peer.remoteDescription) {
        const queued = pendingIceRef.current.get(payload.fromUserId) || [];
        pendingIceRef.current.delete(payload.fromUserId);
        for (const candidate of queued) await peer.addIceCandidate(candidate);
      }
    } catch (reason) {
      showConnectionError(reason, "The secure audio connection could not be completed.");
    }
  }, [accountId, ensurePeer, sendSignal, showConnectionError]);

  const closeOpening = useCallback(() => {
    if (openingTimerRef.current) clearTimeout(openingTimerRef.current);
    openingTimerRef.current = null;
    setOpening(null);
  }, []);

  const finishOpening = useCallback((alert: IncomingCallAlert, message: string) => {
    if (openingTimerRef.current) clearTimeout(openingTimerRef.current);
    setOpening({ alert, message, finished: true });
    openingTimerRef.current = setTimeout(closeOpening, OPENING_RESULT_MS);
  }, [closeOpening]);

  const showIncoming = useCallback((incoming: CallSnapshot) => {
    const current = callRef.current;
    if (current?.id === incoming.id) return;
    if (current && phaseRef.current !== "ended") {
      const socket = socketRef.current;
      if (socket) void emitCallAck(socket, "call:decline", { callId: incoming.id }).catch(() => undefined);
      return;
    }
    if (current) resetCall();
    closeOpening();
    updateCall(incoming);
    updatePhase("incoming");
    setError("");
  }, [closeOpening, resetCall, updateCall, updatePhase]);

  const resumeCall = useCallback(async (timeoutMs = 8_000) => {
    const socket = socketRef.current;
    if (!socket?.connected || !accountId) return;
    const response = await emitCallAck(socket, "call:resume", {}, timeoutMs);
    const resumed = response?.call || null;
    const current = callRef.current;
    if (current) {
      // The call ended while this phone had no connection.
      if (resumed?.id !== current.id && phaseRef.current !== "ended") endCall("Call ended");
      return;
    }
    if (!resumed || phaseRef.current !== "idle") return;
    const participant = resumed.participants.find((item) => item.userId === accountId);
    if (participant?.status === "INVITED") {
      showIncoming(resumed);
      return;
    }
    if (participant?.status !== "JOINED") return;
    updateCall(resumed);
    const microphone = await getRecordingPermissionsAsync();
    if (!microphone.granted) {
      // Restoring a server-side call after login or reinstall must never
      // trigger an unexpected Android microphone prompt. The employee
      // can explicitly tap Answer, which requests access at that point.
      updatePhase("incoming");
      setError("A previous work call is available. Tap Answer to reconnect audio.");
      return;
    }
    updatePhase("connecting");
    await prepareMedia();
    void beginCallSession(resumed.id, colleagueName(resumed, accountId));
    await emitCallAck(socket, "call:accept", { callId: resumed.id }, 8_000);
  }, [accountId, endCall, prepareMedia, showIncoming, updateCall, updatePhase]);

  useEffect(() => {
    if (!authenticated || !accountId) {
      resetCall();
      return;
    }
    if (!online) return;
    const socket = acquireChatSocket(accountId);
    socketRef.current = socket;
    const onSignal = (payload: SignalPayload) => {
      // Strictly one after the other: an answer or a network detail that
      // overtakes its offer leaves the call silent.
      signalQueueRef.current = signalQueueRef.current.then(() => handleSignal(payload));
    };
    const onJoined = (payload: JoinedPayload) => {
      const current = callRef.current;
      if (payload.callId !== current?.id) return;
      if (payload.joinedUserId === accountId && phaseRef.current === "incoming") {
        endCall("Answered on another device");
        return;
      }
      const joined = new Set(payload.joinedUserIds);
      updateCall({
        ...current,
        startedAt: current.startedAt ?? new Date().toISOString(),
        participants: current.participants.map((participant) => joined.has(participant.userId)
          ? { ...participant, status: "JOINED" as const, joinedAt: participant.joinedAt || new Date().toISOString() }
          : participant),
      });
      stopRingback();
      if (phaseRef.current !== "active") updatePhase("connecting");
      const peers = payload.joinedUserId === accountId
        ? payload.joinedUserIds.filter((id) => id !== accountId && accountId.localeCompare(id) < 0)
        : accountId.localeCompare(payload.joinedUserId) < 0 ? [payload.joinedUserId] : [];
      for (const remoteUserId of peers) void offerTo(remoteUserId).catch((reason) => showConnectionError(reason, "Call connection failed."));
    };
    const onParticipant = (payload: { callId: string; userId: string; status: CallParticipantStatus }) => {
      const current = callRef.current;
      if (!current || payload.callId !== current.id) return;
      updateCall({
        ...current,
        participants: current.participants.map((participant) => participant.userId === payload.userId ? { ...participant, status: payload.status } : participant),
      });
      if (["LEFT", "DECLINED", "MISSED"].includes(payload.status)) closePeer(payload.userId);
    };
    const onRinging = (payload: { callId: string }) => {
      if (payload.callId === callRef.current?.id) setRemoteRinging(true);
    };
    const onEnded = (payload: { callId: string; outcome: string }) => {
      const current = callRef.current;
      if (payload.callId !== current?.id || phaseRef.current === "ended") return;
      const mine = current.createdBy === accountId;
      endCall(payload.outcome === "MISSED" ? mine ? "No answer" : "Missed call"
        : payload.outcome === "DECLINED" ? "Call declined" : "Call ended");
    };
    const onConnect = () => void resumeCall().catch(() => undefined);
    // The server announces when this employee's work session ended elsewhere
    // (checked in on another phone, or checked out on the web). Reconcile now
    // so a replaced phone stops sharing location immediately.
    const onWorkSessionEnded = (payload: { deviceId?: string | null } | undefined) => {
      void DevicePreferences.getDeviceId().then((deviceId) => {
        if (payload?.deviceId && payload.deviceId !== deviceId) return;
        return reconcileTracking();
      }).catch(() => undefined);
    };
    socket.on("work-session:ended", onWorkSessionEnded);
    socket.on("call:incoming", showIncoming);
    socket.on("call:signal", onSignal);
    socket.on("call:participant-joined", onJoined);
    socket.on("call:participant", onParticipant);
    socket.on("call:ringing", onRinging);
    socket.on("call:ended", onEnded);
    socket.on("connect", onConnect);
    if (socket.connected) onConnect();
    return () => {
      socket.off("work-session:ended", onWorkSessionEnded);
      socket.off("call:incoming", showIncoming);
      socket.off("call:signal", onSignal);
      socket.off("call:participant-joined", onJoined);
      socket.off("call:participant", onParticipant);
      socket.off("call:ringing", onRinging);
      socket.off("call:ended", onEnded);
      socket.off("connect", onConnect);
      socketRef.current = null;
      releaseChatSocket();
      releaseMedia();
    };
  }, [accountId, authenticated, closePeer, endCall, handleSignal, offerTo, online, releaseMedia, resetCall, resumeCall, showConnectionError, showIncoming, updateCall, updatePhase]);

  // The phone rings while the call screen waits for an answer. When the person
  // leaves the app in the meantime, the pop-up takes over from the screen.
  useEffect(() => {
    if (phase !== "incoming" || !call) return;
    if (!appActive) {
      void showCallAlert(alertFromCall(call));
      return;
    }
    void hideCallAlert(call.id);
    startRingtone(RINGTONE_OWNER);
    socketRef.current?.emit("call:ringing", { callId: call.id });
    reportCallDiagnostic("RINGING_SCREEN");
    // Only a new call, not each change of its participants, starts the tone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appActive, call?.id, phase, reportCallDiagnostic]);
  useEffect(() => {
    if (phase !== "incoming") stopRingtone(RINGTONE_OWNER);
  }, [phase]);

  // Not while the phone may be at the ear, where a lit screen takes touches.
  const needsScreen = phase !== "idle" && (phase !== "active" || speaker);
  useEffect(() => {
    if (!needsScreen || !appActive) return;
    keepScreenOn(true);
    return () => keepScreenOn(false);
  }, [appActive, needsScreen]);

  // Held to the ear, the screen goes dark so the cheek cannot press a button.
  const atEar = !speaker && (phase === "ringing" || phase === "connecting" || phase === "active");
  useEffect(() => {
    if (!atEar) return;
    screenOffAtEar(true);
    return () => screenOffAtEar(false);
  }, [atEar]);

  useEffect(() => {
    if (appActive) void clearOldCallAlerts();
  }, [appActive]);

  useEffect(() => {
    if ((phase !== "active" && phase !== "connecting") || !call?.startedAt) {
      setDurationSeconds(0);
      return;
    }
    const tick = () => setDurationSeconds(Math.max(0, Math.floor((Date.now() - new Date(call.startedAt!).getTime()) / 1000)));
    tick();
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, [call?.startedAt, phase]);

  const startCall = useCallback(async (conversation: ChatConversation) => {
    if (phaseRef.current !== "idle") return;
    try {
      requireCheckedIn();
      if ((conversation.memberIds?.length || conversation.members.length) > 6) throw new Error("Group calls currently support up to 6 participants.");
      setError("");
      setRemoteRinging(false);
      updatePhase("ringing");
      const socket = await ensureRealtimeReady();
      await prepareMedia();
      const verifiedMicrophone = await getRecordingPermissionsAsync();
      if (!verifiedMicrophone.granted || !localStreamRef.current?.getAudioTracks().some((track) => track.readyState === "live")) {
        throw new Error("Microphone access was not confirmed. No call was placed.");
      }
      await requestCallSessions();
      const response = await emitCallAck(socket, "call:start", {
        conversationId: conversation.id,
        participantIds: conversation.memberIds || conversation.members.map((member) => member.id),
      });
      if (!response?.ok || !response.call) throw new Error(response?.error || "The call could not start.");
      updateCall(response.call);
      updatePhase("ringing");
      startRingback();
      void beginCallSession(response.call.id, colleagueName(response.call, accountId));
    } catch (reason) {
      resetCall();
      Alert.alert("Call unavailable", userFacingError(reason, "The audio call could not start."));
    }
  }, [accountId, ensureRealtimeReady, prepareMedia, requireCheckedIn, resetCall, updateCall, updatePhase]);

  const acceptCall = useCallback(async () => {
    const active = callRef.current;
    if (!active || phaseRef.current !== "incoming") return;
    try {
      updatePhase("connecting");
      setError("");
      stopRingtone(RINGTONE_OWNER);
      const [socket] = await Promise.all([connectedSocket(), prepareMedia()]);
      if (callRef.current?.id !== active.id) return;
      const response = await emitCallAck(socket, "call:accept", { callId: active.id });
      if (callRef.current?.id !== active.id) return;
      if (!response?.ok) throw new Error(response?.error || "This call is no longer available.");
      if (response.call) updateCall(response.call);
      // After answering, so the question never costs the caller's patience.
      void requestCallSessions().then(() => {
        const current = callRef.current;
        if (current?.id !== active.id || phaseRef.current === "ended") return;
        return beginCallSession(active.id, colleagueName(active, accountId)).then(() => {
          if (phaseRef.current === "active") markCallSessionActive(active.id);
        });
      }).catch(() => undefined);
    } catch (reason) {
      if (reason instanceof CallReplacedError || callRef.current?.id !== active.id) return;
      endCallSession(active.id);
      releaseMedia();
      setError(userFacingError(reason, "The call could not be answered."));
      updatePhase("error");
    }
  }, [accountId, connectedSocket, prepareMedia, releaseMedia, updateCall, updatePhase]);

  const declineCall = useCallback(async () => {
    const active = callRef.current;
    if (active) void socketRef.current?.emitWithAck("call:decline", { callId: active.id }).catch(() => undefined);
    resetCall();
  }, [resetCall]);

  const leaveCall = useCallback(async () => {
    const active = callRef.current;
    if (active) void socketRef.current?.emitWithAck("call:leave", { callId: active.id, reason: "user-ended" }).catch(() => undefined);
    resetCall();
  }, [resetCall]);

  /** Opens the call behind a tapped notification, or says plainly that it is over. */
  const openFromAlert = useCallback(async (alert: IncomingCallAlert, answer: boolean) => {
    void hideCallAlert(alert.callId);
    const isOpen = () => callRef.current?.id === alert.callId && phaseRef.current !== "ended";
    if (callRef.current && !isOpen() && phaseRef.current !== "ended") return;
    if (!isOpen()) {
      if (openingTimerRef.current) clearTimeout(openingTimerRef.current);
      setOpening({ alert, message: "Opening the call…", finished: false });
      try {
        await connectedSocket();
        await resumeCall();
      } catch {
        if (!isOpen()) finishOpening(alert, "The call could not be opened. Check data or Wi-Fi.");
        return;
      }
      if (!isOpen()) {
        finishOpening(alert, "This call has already ended.");
        return;
      }
      closeOpening();
    }
    if (answer) await acceptCall();
  }, [acceptCall, closeOpening, connectedSocket, finishOpening, resumeCall]);

  // Kept apart from the live connection: a tap must be noticed even when the
  // app was closed and has not connected yet.
  useEffect(() => {
    if (!authenticated || !accountId) return;
    const onResponse = (response: Notifications.NotificationResponse) => {
      const alert = readIncomingCall(response.notification.request.content.data);
      if (!alert) return;
      Notifications.clearLastNotificationResponse();
      if (response.actionIdentifier === DECLINE_CALL_ACTION) {
        if (callRef.current?.id === alert.callId) void declineCall();
        return;
      }
      void openFromAlert(alert, response.actionIdentifier === ANSWER_CALL_ACTION);
    };
    const responses = Notifications.addNotificationResponseReceivedListener(onResponse);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) onResponse(response);
    }).catch(() => undefined);
    // The push also reaches an open app. When the live connection missed the
    // call (it can look alive after a network change), connect again.
    const received = Notifications.addNotificationReceivedListener((notification) => {
      const alert = readIncomingCall(notification.request.content.data);
      if (!alert || AppState.currentState !== "active") return;
      setTimeout(() => {
        if (callRef.current?.id === alert.callId || phaseRef.current !== "idle") return;
        void resumeCall(4_000).catch(() => socketRef.current?.disconnect().connect());
      }, 1_500);
    });
    return () => {
      responses.remove();
      received.remove();
    };
  }, [accountId, authenticated, declineCall, openFromAlert, resumeCall]);

  useEffect(() => subscribeCallSessionEnd((callId) => {
    if (callRef.current?.id === callId) void (phaseRef.current === "incoming" ? declineCall() : leaveCall());
  }), [declineCall, leaveCall]);

  useEffect(() => NetInfo.addEventListener((state) => {
    const nextType = `${state.type}:${state.isConnected === false ? "offline" : "online"}`;
    if (nextType === networkTypeRef.current) return;
    const previous = networkTypeRef.current;
    networkTypeRef.current = nextType;
    if (!callRef.current || state.isConnected === false) return;
    // Connect again at once: with the screen off, Android freezes the timers
    // that Socket.IO waits on, and the server ends a call it cannot reach.
    socketRef.current?.disconnect().connect();
    if (!["connecting", "active"].includes(phaseRef.current)) return;
    reportCallDiagnostic("NETWORK_CHANGED", { previous, current: nextType });
    for (const [remoteUserId, peer] of peersRef.current) {
      peer.restartIce();
      if (accountId.localeCompare(remoteUserId) >= 0) continue;
      void peer.createOffer({ iceRestart: true }).then(async (offer) => {
        await peer.setLocalDescription(offer);
        await sendSignal(remoteUserId, "offer", offer);
      }).catch(() => reportCallDiagnostic("ICE_RESTART_FAILED", { remoteUserId }));
    }
  }), [accountId, reportCallDiagnostic, sendSignal]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }, [muted]);

  const toggleSpeaker = useCallback(() => {
    const next = !speaker;
    DeviceAudioModule.setSpeakerphone(next);
    if (callRef.current) routeCallSession(callRef.current.id, next);
    speakerRef.current = next;
    setSpeaker(next);
  }, [speaker]);

  const value = useMemo<CallContextValue>(() => ({
    call,
    phase,
    muted,
    speaker,
    durationSeconds,
    error,
    startCall,
    acceptCall,
    declineCall,
    leaveCall,
    toggleMute,
    toggleSpeaker,
  }), [acceptCall, call, declineCall, durationSeconds, error, leaveCall, muted, phase, speaker, startCall, toggleMute, toggleSpeaker]);

  return (
    <CallContext.Provider value={value}>
      {children}
      {call ? <CallScreen value={value} accountId={accountId} remoteRinging={remoteRinging} />
        : opening ? <OpeningCallScreen finished={opening.finished} message={opening.message} name={opening.alert.callerName} onClose={closeOpening} /> : null}
    </CallContext.Provider>
  );
}

export function useCall(): CallContextValue {
  const context = useContext(CallContext);
  if (!context) throw new Error("useCall must be used inside CallProvider.");
  return context;
}

export const initialCallContext = EMPTY_CONTEXT;
