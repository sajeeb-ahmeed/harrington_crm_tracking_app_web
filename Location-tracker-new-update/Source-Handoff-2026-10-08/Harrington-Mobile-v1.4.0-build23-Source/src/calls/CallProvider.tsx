import Feather from "@expo/vector-icons/Feather";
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
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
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
import { fonts } from "../theme/typography";
import type {
  CallAck,
  CallConfig,
  CallContextValue,
  CallParticipantStatus,
  CallPhase,
  CallSnapshot,
} from "./types";
import { isIncomingCallNotification } from "../notifications/service";
import { DevicePreferences } from "../auth/session";
import { reconcileTracking } from "../tracking/service";
import { setUpdateCallActive } from "../updates/automaticUpdates";
import {
  finishNativeCall,
  markNativeCallActive,
  showNativeIncomingCall,
  showNativeOutgoingCall,
  subscribeNativeCallActions,
} from "./nativeCalling";

const CallContext = createContext<CallContextValue | null>(null);

type SignalPayload = {
  callId: string;
  fromUserId: string;
  type: "offer" | "answer" | "ice";
  data: unknown;
};

const EMPTY_CONTEXT: Omit<CallContextValue, "startCall" | "acceptCall" | "declineCall" | "leaveCall" | "toggleMute" | "toggleSpeaker"> = {
  call: null,
  phase: "idle",
  muted: false,
  speaker: false,
  durationSeconds: 0,
  error: "",
};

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

export function CallProvider({ children }: PropsWithChildren) {
  const authenticated = useAppStore((state) => state.authenticated);
  const account = useAppStore((state) => state.account);
  const checkedIn = useAppStore((state) => state.attendanceCheckedIn);
  const [call, setCall] = useState<CallSnapshot | null>(null);
  const [phase, setPhase] = useState<CallPhase>("idle");
  // An app update never restarts the app during a call.
  useEffect(() => {
    setUpdateCallActive(phase === "incoming" || phase === "ringing" || phase === "connecting" || phase === "active");
  }, [phase]);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [error, setError] = useState("");
  const socketRef = useRef<Socket | null>(null);
  const callRef = useRef<CallSnapshot | null>(null);
  const phaseRef = useRef<CallPhase>("idle");
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef(new Map<string, RTCPeerConnection>());
  const pendingIceRef = useRef(new Map<string, unknown[]>());
  const configRef = useRef<CallConfig | null>(null);
  const networkTypeRef = useRef("unknown");

  const updateCall = useCallback((next: CallSnapshot | null) => {
    callRef.current = next;
    setCall(next);
  }, []);
  const updatePhase = useCallback((next: CallPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const closePeer = useCallback((userId: string) => {
    const peer = peersRef.current.get(userId);
    peer?.close();
    peersRef.current.delete(userId);
    pendingIceRef.current.delete(userId);
  }, []);

  const releaseMedia = useCallback(() => {
    for (const peer of peersRef.current.values()) peer.close();
    peersRef.current.clear();
    pendingIceRef.current.clear();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current?.release(false);
    localStreamRef.current = null;
    DeviceAudioModule.stopRingtone();
    DeviceAudioModule.endAudioCall();
    setMuted(false);
    setSpeaker(false);
  }, []);

  const resetCall = useCallback(() => {
    releaseMedia();
    configRef.current = null;
    updateCall(null);
    updatePhase("idle");
    setDurationSeconds(0);
    setError("");
  }, [releaseMedia, updateCall, updatePhase]);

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

  const ensureRealtimeReady = useCallback(async () => {
    // A native Answer action can cold-start the React app from the lock screen.
    // Give authentication/navigation enough time to construct the shared
    // socket instead of failing the call during that short boot window.
    const deadline = Date.now() + 10_000;
    while (!socketRef.current && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const socket = socketRef.current;
    if (!socket) throw new Error("Live calling is reconnecting. Try again in a moment.");
    try {
      const health = await apiJson<{ ok: boolean }>("/api/realtime-health");
      if (!health.ok) throw new Error("Realtime health check failed.");
      await waitForChatSocketConnection(socket);
      return socket;
    } catch {
      throw new Error("Live calling service is unavailable. Please try again shortly or contact an administrator.");
    }
  }, []);

  const prepareMedia = useCallback(async () => {
    if (localStreamRef.current) return localStreamRef.current;
    const microphone = await requestRecordingPermissionsAsync();
    if (!microphone.granted) throw new Error("Microphone permission is required for audio calls. Allow it in Android Settings and try again.");
    await callConfig();
    DeviceAudioModule.beginAudioCall(false);
    const stream = await mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    const verifiedMicrophone = await getRecordingPermissionsAsync();
    const liveAudioTracks = stream.getAudioTracks().filter((track) => track.readyState === "live");
    if (!verifiedMicrophone.granted || liveAudioTracks.length === 0) {
      stream.getTracks().forEach((track) => track.stop());
      DeviceAudioModule.endAudioCall();
      throw new Error("Microphone permission is required for audio calls. Allow it in Android Settings and try again.");
    }
    localStreamRef.current = stream;
    return stream;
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

  const ensurePeer = useCallback(async (remoteUserId: string) => {
    const existing = peersRef.current.get(remoteUserId);
    if (existing) return existing;
    const stream = await prepareMedia();
    const config = await callConfig();
    const peer = new RTCPeerConnection({ iceServers: config.iceServers });
    for (const track of stream.getTracks()) peer.addTrack(track, stream);
    peer.onicecandidate = (event: { candidate: RTCIceCandidate | null }) => {
      if (event.candidate) void sendSignal(remoteUserId, "ice", event.candidate.toJSON()).catch(() => undefined);
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") {
        updatePhase("active");
        if (callRef.current?.id) markNativeCallActive(callRef.current.id);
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
        if (String(account?.id || "").localeCompare(remoteUserId) < 0) {
          void peer.createOffer({ iceRestart: true }).then(async (offer) => {
            await peer.setLocalDescription(offer);
            await sendSignal(remoteUserId, "offer", offer);
          }).catch(() => undefined);
        }
      }
    };
    peersRef.current.set(remoteUserId, peer);
    return peer;
  }, [account?.id, callConfig, prepareMedia, reportCallDiagnostic, sendSignal, updatePhase]);

  const offerTo = useCallback(async (remoteUserId: string) => {
    if (!account?.id || remoteUserId === account.id) return;
    const peer = await ensurePeer(remoteUserId);
    if (peer.signalingState !== "stable") return;
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await sendSignal(remoteUserId, "offer", offer);
  }, [account?.id, ensurePeer, sendSignal]);

  const handleSignal = useCallback(async (payload: SignalPayload) => {
    const active = callRef.current;
    if (!active || payload.callId !== active.id || payload.fromUserId === account?.id) return;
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
      setError(userFacingError(reason, "The secure audio connection could not be completed."));
    }
  }, [account?.id, ensurePeer, sendSignal]);

  const showIncoming = useCallback((incoming: CallSnapshot) => {
    const current = callRef.current;
    if (current && current.id !== incoming.id) {
      const socket = socketRef.current;
      if (socket) void emitCallAck(socket, "call:decline", { callId: incoming.id }).catch(() => undefined);
      return;
    }
    updateCall(incoming);
    updatePhase("incoming");
    setError("");
    DeviceAudioModule.startRingtone();
    void showNativeIncomingCall(incoming);
  }, [updateCall, updatePhase]);

  useEffect(() => {
    if (!authenticated || !account?.id) {
      resetCall();
      return;
    }
    let socket: Socket;
    try {
      socket = acquireChatSocket();
      socketRef.current = socket;
    } catch {
      return;
    }
    const onIncoming = (incoming: CallSnapshot) => showIncoming(incoming);
    const onSignal = (payload: SignalPayload) => void handleSignal(payload);
    const onJoined = (payload: { callId: string; joinedUserId: string; joinedUserIds: string[] }) => {
      const current = callRef.current;
      if (payload.callId !== current?.id || !account.id) return;
      const joined = new Set(payload.joinedUserIds);
      updateCall({
        ...current,
        participants: current.participants.map((participant) => joined.has(participant.userId)
          ? { ...participant, status: "JOINED" as const, joinedAt: participant.joinedAt || new Date().toISOString() }
          : participant),
      });
      updatePhase("connecting");
      const peers = payload.joinedUserId === account.id
        ? payload.joinedUserIds.filter((id) => id !== account.id && account.id.localeCompare(id) < 0)
        : account.id.localeCompare(payload.joinedUserId) < 0 ? [payload.joinedUserId] : [];
      for (const remoteUserId of peers) void offerTo(remoteUserId).catch((reason) => setError(userFacingError(reason, "Call connection failed.")));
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
    const onEnded = (payload: { callId: string; outcome: string }) => {
      if (payload.callId !== callRef.current?.id) return;
      finishNativeCall(payload.callId, payload.outcome === "MISSED" ? "missed" : payload.outcome === "DECLINED" ? "declined" : "remote");
      releaseMedia();
      updatePhase("ended");
      setError(payload.outcome === "MISSED" ? "No answer" : payload.outcome === "DECLINED" ? "Call declined" : "Call ended");
      setTimeout(resetCall, 1_500);
    };
    const resume = async () => {
      try {
        const response = await emitCallAck(socket, "call:resume", {}, 8_000);
        const resumed = response?.call || null;
        if (!resumed || callRef.current) return;
        const participant = resumed.participants.find((item) => item.userId === account.id);
        if (participant?.status === "INVITED") showIncoming(resumed);
        else if (participant?.status === "JOINED") {
          updateCall(resumed);
          const microphone = await getRecordingPermissionsAsync();
          if (!microphone.granted) {
            // Restoring a server-side call after login or reinstall must never
            // trigger an unexpected Android microphone prompt. The employee
            // can explicitly tap Answer, which requests access at that point.
            updatePhase("incoming");
            setError("A previous work call is available. Tap Answer to reconnect audio.");
          } else {
            updatePhase("connecting");
            await prepareMedia();
            await emitCallAck(socket, "call:accept", { callId: resumed.id }, 8_000);
          }
        }
      } catch {
        // Realtime reconnection continues in the background.
      }
    };
    let handledNotificationId = "";
    const onNotificationResponse = (response: Notifications.NotificationResponse) => {
      if (!isIncomingCallNotification(response)) return;
      const notificationId = response.notification.request.identifier;
      if (notificationId && notificationId === handledNotificationId) return;
      handledNotificationId = notificationId;
      void ensureRealtimeReady().then(() => resume()).catch(() => undefined);
    };
    const notificationSubscription = Notifications.addNotificationResponseReceivedListener(onNotificationResponse);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) onNotificationResponse(response);
    }).catch(() => undefined);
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
    socket.on("call:incoming", onIncoming);
    socket.on("call:signal", onSignal);
    socket.on("call:participant-joined", onJoined);
    socket.on("call:participant", onParticipant);
    socket.on("call:ended", onEnded);
    socket.on("connect", resume);
    if (socket.connected) void resume();
    return () => {
      socket.off("work-session:ended", onWorkSessionEnded);
      socket.off("call:incoming", onIncoming);
      socket.off("call:signal", onSignal);
      socket.off("call:participant-joined", onJoined);
      socket.off("call:participant", onParticipant);
      socket.off("call:ended", onEnded);
      socket.off("connect", resume);
      notificationSubscription.remove();
      socketRef.current = null;
      releaseChatSocket();
      releaseMedia();
    };
  }, [account?.id, authenticated, closePeer, ensureRealtimeReady, handleSignal, offerTo, prepareMedia, releaseMedia, resetCall, showIncoming, updateCall, updatePhase]);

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
      updatePhase("ringing");
      const socket = await ensureRealtimeReady();
      await prepareMedia();
      const verifiedMicrophone = await getRecordingPermissionsAsync();
      if (!verifiedMicrophone.granted || !localStreamRef.current?.getAudioTracks().some((track) => track.readyState === "live")) {
        throw new Error("Microphone access was not confirmed. No call was placed.");
      }
      const response = await emitCallAck(socket, "call:start", {
        conversationId: conversation.id,
        participantIds: conversation.memberIds || conversation.members.map((member) => member.id),
      });
      if (!response?.ok || !response.call) throw new Error(response?.error || "The call could not start.");
      updateCall(response.call);
      updatePhase("ringing");
      await showNativeOutgoingCall(response.call);
    } catch (reason) {
      releaseMedia();
      resetCall();
      Alert.alert("Call unavailable", userFacingError(reason, "The audio call could not start."));
    }
  }, [ensureRealtimeReady, prepareMedia, releaseMedia, requireCheckedIn, resetCall, updateCall, updatePhase]);

  const acceptCall = useCallback(async () => {
    const active = callRef.current;
    const socket = socketRef.current;
    if (!active || !socket) return;
    try {
      DeviceAudioModule.stopRingtone();
      updatePhase("connecting");
      await waitForChatSocketConnection(socket);
      await prepareMedia();
      const response = await emitCallAck(socket, "call:accept", { callId: active.id });
      if (!response?.ok) throw new Error(response?.error || "This call is no longer available.");
      if (response.call) updateCall(response.call);
    } catch (reason) {
      setError(userFacingError(reason, "The call could not be answered."));
      updatePhase("error");
    }
  }, [prepareMedia, updateCall, updatePhase]);

  const declineCall = useCallback(async () => {
    const active = callRef.current;
    if (active) void socketRef.current?.emitWithAck("call:decline", { callId: active.id }).catch(() => undefined);
    if (active) finishNativeCall(active.id, "declined");
    resetCall();
  }, [resetCall]);

  const leaveCall = useCallback(async () => {
    const active = callRef.current;
    if (active) void socketRef.current?.emitWithAck("call:leave", { callId: active.id, reason: "user-ended" }).catch(() => undefined);
    if (active) finishNativeCall(active.id, "remote");
    resetCall();
  }, [resetCall]);

  useEffect(() => subscribeNativeCallActions({
    answer: (callId) => {
      if (callRef.current?.id === callId) void acceptCall();
      else void ensureRealtimeReady().then(async (socket) => {
        const response = await emitCallAck(socket, "call:resume", {}, 8_000);
        if (!response.call || response.call.id !== callId) return;
        updateCall(response.call);
        updatePhase("incoming");
        await acceptCall();
      }).catch(() => finishNativeCall(callId, "failed"));
    },
    end: (callId) => {
      if (callRef.current?.id === callId) void (phaseRef.current === "incoming" ? declineCall() : leaveCall());
    },
  }), [acceptCall, declineCall, ensureRealtimeReady, leaveCall, updateCall, updatePhase]);

  useEffect(() => NetInfo.addEventListener((state) => {
    const nextType = `${state.type}:${state.isConnected === false ? "offline" : "online"}`;
    if (nextType === networkTypeRef.current) return;
    const previous = networkTypeRef.current;
    networkTypeRef.current = nextType;
    if (!callRef.current || !["connecting", "active"].includes(phaseRef.current)) return;
    reportCallDiagnostic("NETWORK_CHANGED", { previous, current: nextType });
    for (const [remoteUserId, peer] of peersRef.current) {
      peer.restartIce();
      if (String(account?.id || "").localeCompare(remoteUserId) >= 0) continue;
      void peer.createOffer({ iceRestart: true }).then(async (offer) => {
        await peer.setLocalDescription(offer);
        await sendSignal(remoteUserId, "offer", offer);
      }).catch(() => reportCallDiagnostic("ICE_RESTART_FAILED", { remoteUserId }));
    }
  }), [account?.id, reportCallDiagnostic, sendSignal]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }, [muted]);

  const toggleSpeaker = useCallback(() => {
    const next = !speaker;
    DeviceAudioModule.setSpeakerphone(next);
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
      <CallOverlay value={value} accountId={account?.id || ""} />
    </CallContext.Provider>
  );
}

export function useCall(): CallContextValue {
  const context = useContext(CallContext);
  if (!context) throw new Error("useCall must be used inside CallProvider.");
  return context;
}

function CallOverlay({ value, accountId }: { value: CallContextValue; accountId: string }) {
  const { call, phase, muted, speaker, durationSeconds, error } = value;
  if (!call || phase === "idle") return null;
  const creator = call.profiles.find((profile) => profile.id === call.createdBy);
  const other = call.profiles.find((profile) => profile.id !== accountId);
  const title = call.conversationType === "GROUP" ? call.conversationName || "Group audio call" : other?.name || creator?.name || "Audio call";
  const joined = call.participants.filter((participant) => participant.status === "JOINED");
  const status = phase === "incoming" ? `${creator?.name || "A colleague"} is calling`
    : phase === "ringing" ? "Calling…"
      : phase === "connecting" ? "Connecting securely…"
        : phase === "active" ? formatClock(durationSeconds)
          : error || "Call ended";
  return (
    <Modal animationType="fade" statusBarTranslucent visible transparent={false}>
      <SafeAreaView style={styles.callScreen}>
        <View style={styles.callGlow} />
        <View style={styles.securePill}><Feather color="#9FD5B9" name="shield" size={12} /><Text style={styles.secureText}>Encrypted audio · DTLS-SRTP</Text></View>
        <View style={styles.callIdentity}>
          <View style={styles.avatarStack}>
            {call.profiles.slice(0, 3).map((profile, index) => <View key={profile.id} style={[styles.callAvatar, { marginLeft: index ? -14 : 0, zIndex: 3 - index }]}><Text style={styles.callAvatarText}>{initials(profile.name)}</Text></View>)}
          </View>
          <Text numberOfLines={2} style={styles.callTitle}>{title}</Text>
          <Text style={styles.callStatus}>{status}</Text>
          {call.conversationType === "GROUP" ? <Text style={styles.callCount}>{joined.length} connected · {call.participants.length} invited</Text> : null}
        </View>
        <ScrollView contentContainerStyle={styles.participantList} horizontal showsHorizontalScrollIndicator={false}>
          {call.profiles.map((profile) => {
            const participant = call.participants.find((item) => item.userId === profile.id);
            return <View key={profile.id} style={styles.participantChip}><View style={[styles.participantDot, participant?.status === "JOINED" && styles.participantDotActive]} /><Text numberOfLines={1} style={styles.participantName}>{profile.id === accountId ? "You" : profile.name}</Text><Text style={styles.participantState}>{participantLabel(participant?.status)}</Text></View>;
          })}
        </ScrollView>
        <View style={styles.callActions}>
          {phase === "incoming" ? (
            <>
              <CallAction color="#A8453C" icon="phone-off" label="Decline" onPress={() => void value.declineCall()} />
              <CallAction color="#16845E" icon="phone" label="Answer" onPress={() => void value.acceptCall()} />
            </>
          ) : phase === "error" ? (
            <CallAction color="#A8453C" icon="x" label="Close" onPress={() => void value.leaveCall()} />
          ) : (
            <>
              <CallAction active={muted} icon={muted ? "mic-off" : "mic"} label={muted ? "Unmute" : "Mute"} onPress={value.toggleMute} />
              <CallAction active={speaker} icon="volume-2" label="Speaker" onPress={value.toggleSpeaker} />
              <CallAction color="#A8453C" icon="phone-off" label="End" onPress={() => void value.leaveCall()} />
            </>
          )}
        </View>
        {phase === "connecting" ? <ActivityIndicator color="#D8B26A" style={styles.callSpinner} /> : null}
      </SafeAreaView>
    </Modal>
  );
}

function CallAction({ icon, label, onPress, color = "#18372D", active = false }: { icon: keyof typeof Feather.glyphMap; label: string; onPress: () => void; color?: string; active?: boolean }) {
  return <Pressable accessibilityLabel={label} accessibilityRole="button" onPress={onPress} style={styles.actionWrap}><View style={[styles.actionButton, { backgroundColor: active ? "#D8B26A" : color }]}><Feather color={active ? "#08140F" : "#F7F3E9"} name={icon} size={24} /></View><Text style={styles.actionLabel}>{label}</Text></Pressable>;
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "H";
const formatClock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
const participantLabel = (status?: CallParticipantStatus) => status === "JOINED" ? "Connected" : status === "INVITED" ? "Ringing" : status === "MISSED" ? "No answer" : status === "DECLINED" ? "Declined" : "Left";

const styles = StyleSheet.create({
  callScreen: { alignItems: "center", backgroundColor: "#061A14", flex: 1, justifyContent: "space-between", overflow: "hidden", paddingBottom: 36, paddingHorizontal: 24, paddingTop: 24 },
  callGlow: { backgroundColor: "rgba(23,111,78,0.36)", borderRadius: 220, height: 440, position: "absolute", top: -170, width: 440 },
  securePill: { alignItems: "center", alignSelf: "center", backgroundColor: "rgba(255,255,255,0.06)", borderColor: "rgba(159,213,185,0.18)", borderRadius: 18, borderWidth: 1, flexDirection: "row", gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
  secureText: { color: "#9FD5B9", fontFamily: fonts.medium, fontSize: 10, letterSpacing: 0.25 },
  callIdentity: { alignItems: "center", flex: 1, justifyContent: "center", width: "100%" },
  avatarStack: { alignItems: "center", flexDirection: "row", justifyContent: "center", marginBottom: 24, minHeight: 90 },
  callAvatar: { alignItems: "center", backgroundColor: "#176F4E", borderColor: "#D8B26A", borderRadius: 46, borderWidth: 2, height: 88, justifyContent: "center", width: 88 },
  callAvatarText: { color: "#F7F3E9", fontFamily: fonts.bold, fontSize: 25 },
  callTitle: { color: "#F7F3E9", fontFamily: fonts.semibold, fontSize: 26, lineHeight: 32, maxWidth: 310, textAlign: "center" },
  callStatus: { color: "#C3CEC8", fontFamily: fonts.medium, fontSize: 14, marginTop: 10 },
  callCount: { color: "#7F9189", fontFamily: fonts.regular, fontSize: 11, marginTop: 7 },
  participantList: { alignItems: "center", gap: 8, paddingBottom: 24, paddingHorizontal: 4 },
  participantChip: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.055)", borderColor: "rgba(255,255,255,0.08)", borderRadius: 14, borderWidth: 1, minWidth: 100, paddingHorizontal: 12, paddingVertical: 10 },
  participantDot: { backgroundColor: "#6A746F", borderRadius: 4, height: 7, marginBottom: 6, width: 7 },
  participantDotActive: { backgroundColor: "#4FC795" },
  participantName: { color: "#EEF1ED", fontFamily: fonts.medium, fontSize: 11, maxWidth: 90 },
  participantState: { color: "#82908A", fontFamily: fonts.regular, fontSize: 9, marginTop: 3 },
  callActions: { alignItems: "center", flexDirection: "row", gap: 28, justifyContent: "center", minHeight: 92, width: "100%" },
  actionWrap: { alignItems: "center", gap: 8 },
  actionButton: { alignItems: "center", borderRadius: 31, height: 62, justifyContent: "center", width: 62 },
  actionLabel: { color: "#C6D0CB", fontFamily: fonts.medium, fontSize: 10 },
  callSpinner: { bottom: 145, position: "absolute" },
});

export const initialCallContext = EMPTY_CONTEXT;
