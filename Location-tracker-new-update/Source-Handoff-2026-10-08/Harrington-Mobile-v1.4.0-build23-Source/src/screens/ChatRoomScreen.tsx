import Feather from "@expo/vector-icons/Feather";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as ImagePicker from "expo-image-picker";
import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { VideoView, useVideoPlayer } from "expo-video";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, apiJson, userFacingError } from "../api/client";
import { prepareImageForUpload, uploadNativeFileJson } from "../api/uploads";
import { Session } from "../auth/session";
import { useCall } from "../calls/CallProvider";
import { acquireChatSocket, releaseChatSocket } from "../chat/realtime";
import type { ChatAttachment, ChatConversation, ChatMessage, ChatPagination, ChatPerson } from "../chat/types";
import { AuthenticatedImage } from "../components/AuthenticatedImage";
import { ENV } from "../config/env";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { getMessageLocationSnapshot } from "../tracking/messageSnapshot";
import { fonts } from "../theme/typography";
import { OfflineQueue } from "../sync/offlineQueue";
import { syncAppMutations } from "../sync/service";
import { readCache, writeCache } from "../storage/cache";

type Props = NativeStackScreenProps<RootStackParamList, "ChatRoom">;

const PLAYBACK_AUDIO_MODE = {
  allowsRecording: false,
  interruptionMode: "doNotMix" as const,
  playsInSilentMode: true,
  shouldPlayInBackground: false,
  shouldRouteThroughEarpiece: false,
};
type MessageResponse = {
  conversation: ChatConversation;
  members: ChatPerson[];
  messages: ChatMessage[];
  pagination: ChatPagination;
};

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "HF";
const messageTime = (value: string) => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const formatCallDuration = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;

export function ChatRoomScreen({ navigation, route }: Props) {
  const { startCall } = useCall();
  const account = useAppStore((state) => state.account);
  const checkedIn = useAppStore((state) => state.attendanceCheckedIn);
  const [conversation, setConversation] = useState(route.params.conversation);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [members, setMembers] = useState<ChatPerson[]>(route.params.conversation.members || []);
  const [text, setText] = useState("");
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [typingUserIds, setTypingUserIds] = useState<string[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [forwardingMessage, setForwardingMessage] = useState<ChatMessage | null>(null);
  const [forwardTargets, setForwardTargets] = useState<ChatConversation[]>([]);
  const [forwardBusy, setForwardBusy] = useState(false);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 250);
  const lastMutationSyncAt = useAppStore((state) => state.lastMutationSyncAt);

  const appendMessage = useCallback((message: ChatMessage) => {
    setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
  }, []);

  const loadMessages = useCallback(async (silent = false, query = "") => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const search = query.trim() ? `&search=${encodeURIComponent(query.trim())}` : "";
      const result = await apiJson<MessageResponse>(`/api/chat?mode=messages&conversationId=${encodeURIComponent(conversation.id)}&page=1&limit=100${search}`);
      setConversation((current) => ({ ...current, ...result.conversation, members: result.members || current.members }));
      setMembers(result.members || []);
      setMessages(result.messages || []);
      writeCache(`chat:room:${conversation.id}`, { conversation: result.conversation, members: result.members || [], messages: result.messages || [] });
      await apiJson<{ ok: true }>("/api/chat", {
        method: "PATCH",
        body: JSON.stringify({ action: "MARK_READ", conversationId: conversation.id }),
      });
    } catch (reason) {
      const cached = readCache<{ conversation: ChatConversation; members: ChatPerson[]; messages: ChatMessage[] }>(`chat:room:${conversation.id}`);
      if (cached) {
        setConversation((current) => ({ ...current, ...cached.conversation }));
        setMembers(cached.members || []);
        const pending = OfflineQueue.list(100).filter((mutation) => mutation.kind === "CHAT_MESSAGE" && mutation.body.conversationId === conversation.id).map((mutation) => ({
          id: `pending:${mutation.id}`,
          conversationId: conversation.id,
          senderId: account?.id || "self",
          text: String(mutation.body.text || ""),
          createdAt: String(mutation.body.occurredAt || mutation.createdAt),
          replyToMessageId: mutation.body.replyToMessageId ? String(mutation.body.replyToMessageId) : null,
          clientMutationId: mutation.id,
          attachments: [],
          delivery: { state: "PENDING" as const, readByCount: 0, recipientCount: Math.max(1, (cached.members || []).length - 1) },
        }));
        setMessages([...(cached.messages || []), ...pending.filter((item) => !(cached.messages || []).some((message) => message.clientMutationId === item.clientMutationId))]);
        setError("Showing saved messages. New updates will sync automatically.");
      } else setError(reason instanceof Error ? reason.message : "Messages could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [account?.id, conversation.id]);

  useEffect(() => { void loadMessages(); }, [loadMessages]);
  useEffect(() => { if (lastMutationSyncAt) void loadMessages(true, searchQuery); }, [lastMutationSyncAt, loadMessages, searchQuery]);

  useEffect(() => {
    let socket;
    try {
      socket = acquireChatSocket();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Live chat is unavailable.");
      return;
    }
    const onConnect = () => {
      setConnected(true);
      socket.emit("conversation:join", conversation.id);
      void loadMessages(true);
    };
    const onDisconnect = () => setConnected(false);
    const onMessage = (message: ChatMessage) => {
      if (message.conversationId !== conversation.id) return;
      appendMessage(message);
      void apiJson<{ ok: true }>("/api/chat", { method: "PATCH", body: JSON.stringify({ action: "MARK_READ", conversationId: conversation.id }) }).catch(() => undefined);
    };
    const onMessageLocation = (payload: { conversationId?: string; messageId?: string; location?: ChatMessage["location"] }) => {
      if (payload.conversationId !== conversation.id || !payload.messageId || !payload.location) return;
      setMessages((current) => current.map((message) => message.id === payload.messageId
        ? { ...message, location: payload.location, locationShared: true }
        : message));
    };
    const onTypingStart = (payload: { conversationId?: string; userId?: string }) => {
      if (payload.conversationId !== conversation.id || !payload.userId || payload.userId === account?.id) return;
      setTypingUserIds((current) => current.includes(payload.userId as string) ? current : [...current, payload.userId as string]);
    };
    const onTypingStop = (payload: { conversationId?: string; userId?: string }) => {
      if (payload.conversationId !== conversation.id || !payload.userId) return;
      setTypingUserIds((current) => current.filter((id) => id !== payload.userId));
    };
    const onRead = (payload: { conversationId?: string; userId?: string; readAt?: string }) => {
      if (payload.conversationId !== conversation.id || payload.userId === account?.id || !payload.readAt) return;
      const readAt = new Date(payload.readAt).getTime();
      setMessages((current) => current.map((message) => message.senderId === account?.id && new Date(message.createdAt).getTime() <= readAt
        ? { ...message, delivery: { state: "READ", deliveredAt: message.delivery?.deliveredAt || message.createdAt, readByCount: Math.max(1, message.delivery?.readByCount || 0), recipientCount: message.delivery?.recipientCount || Math.max(1, members.length - 1) } }
        : message));
    };
    const onSnapshot = (payload: { userIds?: string[] }) => setOnlineUserIds(new Set((payload.userIds || []).map(String)));
    const onPresence = (payload: { userId?: string; online?: boolean }) => {
      if (!payload.userId) return;
      setOnlineUserIds((current) => {
        const next = new Set(current);
        if (payload.online) next.add(String(payload.userId)); else next.delete(String(payload.userId));
        return next;
      });
    };
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("message:new", onMessage);
    socket.on("message:location", onMessageLocation);
    socket.on("typing:start", onTypingStart);
    socket.on("typing:stop", onTypingStop);
    socket.on("conversation:read", onRead);
    socket.on("presence:snapshot", onSnapshot);
    socket.on("presence:update", onPresence);
    socket.emit("conversation:join", conversation.id);
    setConnected(socket.connected);
    return () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      socket.emit("typing:stop", { conversationId: conversation.id });
      socket.emit("conversation:leave", conversation.id);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("message:new", onMessage);
      socket.off("message:location", onMessageLocation);
      socket.off("typing:start", onTypingStart);
      socket.off("typing:stop", onTypingStop);
      socket.off("conversation:read", onRead);
      socket.off("presence:snapshot", onSnapshot);
      socket.off("presence:update", onPresence);
      releaseChatSocket();
    };
  }, [account?.id, appendMessage, conversation.id, loadMessages, members.length]);

  const peer = conversation.type === "DIRECT" ? members.find((member) => member.id !== account?.id) : null;
  const title = conversation.name || peer?.name || "Direct conversation";
  const typingNames = typingUserIds.map((id) => members.find((member) => member.id === id)?.name || "A colleague");
  const status = conversation.type === "GROUP"
    ? `${members.length} members`
    : peer && onlineUserIds.has(peer.id)
      ? "Online now"
      : connected ? "Live messages connected" : "Reconnecting…";
  const accessToken = Session.getAccess();

  const showCheckInRequired = () => {
    Alert.alert(
      "Check in required",
      "Start your work session from Home before sending messages or attachments.",
      [
        { text: "Not now", style: "cancel" },
        { text: "Go to Home", onPress: () => navigation.navigate("Home") },
      ],
    );
  };

  const onTextChange = (next: string) => {
    setText(next);
    let socket;
    try { socket = acquireChatSocket(); releaseChatSocket(); } catch { return; }
    socket.emit("typing:start", { conversationId: conversation.id });
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => socket.emit("typing:stop", { conversationId: conversation.id }), 1_200);
  };

  const chooseAttachment = async () => {
    if (!checkedIn) {
      showCheckInRequired();
      return;
    }
    setError("");
    const selection = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      quality: 1,
      selectionLimit: 1,
    });
    if (selection.canceled || !selection.assets[0]) return;
    const picked = selection.assets[0];
    const isVideo = picked.type === "video" || picked.mimeType?.startsWith("video/");
    const maximumBytes = isVideo ? 25 * 1024 * 1024 : 10 * 1024 * 1024;
    if (picked.fileSize && picked.fileSize > maximumBytes) {
      setError(`${isVideo ? "Video" : "Photo"} must be ${maximumBytes / (1024 * 1024)} MB or smaller.`);
      return;
    }
    if (isVideo && picked.mimeType !== "video/mp4" && !picked.fileName?.toLowerCase().endsWith(".mp4")) {
      setError("Choose an MP4 video so it can play reliably in chat.");
      return;
    }
    setUploading(true);
    try {
      const uploadFile = isVideo
        ? {
            uri: picked.uri,
            name: picked.fileName?.toLowerCase().endsWith(".mp4") ? picked.fileName : `chat-video-${Date.now()}.mp4`,
            type: "video/mp4",
          }
        : await prepareImageForUpload(picked, {
            prefix: "chat",
            maxDimension: 1920,
            quality: 0.8,
          });
      const payload = await uploadNativeFileJson<{ attachment: ChatAttachment }>("/api/chat-attachments", "file", uploadFile);
      setPendingAttachments((current) => [...current, payload.attachment].slice(0, 10));
    } catch (reason) {
      setError(reason instanceof ApiError
        ? reason.message
        : "The photo or video could not be attached. Please try again.");
    } finally {
      setUploading(false);
    }
  };

  const uploadVoiceRecording = async (uri: string) => {
    setUploading(true);
    try {
      const payload = await uploadNativeFileJson<{ attachment: ChatAttachment }>("/api/chat-attachments", "file", {
        uri,
        name: `voice-${Date.now()}.m4a`,
        type: "audio/mp4",
      });
      setPendingAttachments((current) => [...current, payload.attachment].slice(0, 10));
    } catch (reason) {
      setError(userFacingError(reason, "The voice message could not be attached."));
    } finally {
      setUploading(false);
    }
  };

  const toggleRecording = async () => {
    if (!checkedIn) return showCheckInRequired();
    setError("");
    try {
      if (recorderState.isRecording) {
        await recorder.stop();
        await setAudioModeAsync(PLAYBACK_AUDIO_MODE);
        if (recorder.uri) await uploadVoiceRecording(recorder.uri);
        return;
      }
      const microphone = await requestRecordingPermissionsAsync();
      if (!microphone.granted) throw new Error("Microphone permission is required to record a voice message. Allow it in Android Settings and try again.");
      await setAudioModeAsync({ ...PLAYBACK_AUDIO_MODE, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record({ forDuration: 120 });
    } catch (reason) {
      setError(userFacingError(reason, "Voice recording could not start."));
    }
  };

  const prepareForward = async (message: ChatMessage) => {
    if (!message.text.trim()) {
      setError("Add a short text caption before forwarding an attachment-only message.");
      return;
    }
    setForwardBusy(true);
    setError("");
    try {
      const result = await apiJson<{ conversations: ChatConversation[] }>("/api/chat?page=1&limit=100");
      setForwardTargets((result.conversations || []).filter((item) => item.id !== conversation.id));
      setForwardingMessage(message);
    } catch (reason) {
      setError(userFacingError(reason, "Forward destinations could not be loaded."));
    } finally {
      setForwardBusy(false);
    }
  };

  const showMessageActions = (message: ChatMessage) => {
    Alert.alert("Message actions", undefined, [
      { text: "Reply", onPress: () => setReplyingTo(message) },
      { text: "Forward", onPress: () => void prepareForward(message) },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const forwardTo = async (target: ChatConversation) => {
    if (!forwardingMessage || forwardBusy) return;
    setForwardBusy(true);
    try {
      await apiJson("/api/chat", {
        method: "POST",
        body: JSON.stringify({
          action: "SEND_MESSAGE",
          conversationId: target.id,
          text: forwardingMessage.text,
          forwardedFromMessageId: forwardingMessage.id,
          clientMutationId: Crypto.randomUUID(),
          occurredAt: new Date().toISOString(),
        }),
      });
      setForwardingMessage(null);
      setError("");
    } catch (reason) {
      setError(userFacingError(reason, "Message could not be forwarded."));
    } finally {
      setForwardBusy(false);
    }
  };

  const send = async () => {
    if (!checkedIn) {
      showCheckInRequired();
      return;
    }
    const cleanText = text.trim();
    if ((!cleanText && pendingAttachments.length === 0) || sending) return;
    setSending(true);
    setError("");
    const clientMutationId = Crypto.randomUUID();
    const occurredAt = new Date().toISOString();
    try {
      const location = await getMessageLocationSnapshot();
      const body = {
        action: "SEND_MESSAGE",
        conversationId: conversation.id,
        text: cleanText,
        attachmentIds: pendingAttachments.map((attachment) => attachment.id),
        replyToMessageId: replyingTo?.id || null,
        location,
        locationMode: location ? "WORK_SESSION_AUTO" : null,
        clientMutationId,
        occurredAt,
      };
      const result = await apiJson<{ message: ChatMessage }>("/api/chat", {
        method: "POST",
        body: JSON.stringify(body),
      });
      appendMessage(result.message);
      setText("");
      setPendingAttachments([]);
      setReplyingTo(null);
      try {
        const socket = acquireChatSocket();
        socket.emit("typing:stop", { conversationId: conversation.id });
        releaseChatSocket();
      } catch { /* The HTTP response already confirms delivery. */ }
    } catch (reason) {
      const retryable = !(reason instanceof ApiError) || reason.status >= 500 || reason.status === 408 || reason.status === 429;
      if (retryable) {
        const location = await getMessageLocationSnapshot().catch(() => null);
        const body = {
          action: "SEND_MESSAGE",
          conversationId: conversation.id,
          text: cleanText,
          attachmentIds: pendingAttachments.map((attachment) => attachment.id),
          replyToMessageId: replyingTo?.id || null,
          location,
          locationMode: location ? "WORK_SESSION_AUTO" : null,
          clientMutationId,
          occurredAt,
        };
        OfflineQueue.enqueue({ id: clientMutationId, kind: "CHAT_MESSAGE", path: "/api/chat", method: "POST", body });
        appendMessage({
          id: `pending:${clientMutationId}`,
          conversationId: conversation.id,
          senderId: account?.id || "self",
          text: cleanText,
          createdAt: occurredAt,
          replyToMessageId: replyingTo?.id || null,
          clientMutationId,
          attachments: pendingAttachments,
          delivery: { state: "PENDING", readByCount: 0, recipientCount: Math.max(1, members.length - 1) },
        });
        useAppStore.getState().set({ mutationQueueCount: OfflineQueue.count() });
        setText("");
        setPendingAttachments([]);
        setReplyingTo(null);
        setError("Message saved on this device. It will send automatically when connected.");
        void syncAppMutations();
      } else {
        setError(userFacingError(reason, "Message could not be sent. Please try again."));
      }
    } finally {
      setSending(false);
    }
  };

  const messageById = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);

  useEffect(() => {
    if (!error) return;
    const timeout = setTimeout(() => setError(""), 6_000);
    return () => clearTimeout(timeout);
  }, [error]);

  return (
    <SafeAreaView edges={["top", "left", "right", "bottom"]} style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.shell}>
        <View style={styles.header}>
          <Pressable accessibilityLabel="Back to chats" onPress={() => navigation.goBack()} style={styles.backButton}><Feather color="#D8B26A" name="arrow-left" size={22} /></Pressable>
          <View style={styles.headerAvatar}>{conversation.type === "GROUP" ? <Feather color="#D8B26A" name="users" size={20} /> : <Text style={styles.headerInitials}>{initials(title)}</Text>}<View style={[styles.headerPresence, peer && onlineUserIds.has(peer.id) && styles.headerPresenceLive]} /></View>
          <View style={styles.headerCopy}><Text numberOfLines={1} style={styles.headerTitle}>{title}</Text><Text style={styles.headerStatus}>{typingNames.length ? `${typingNames.join(", ")} typing…` : status}</Text></View>
          <Pressable accessibilityLabel={`Audio call ${title}`} onPress={() => void startCall(conversation)} style={styles.callButton}><Feather color="#F2D089" name="phone" size={18} /></Pressable>
          <Pressable accessibilityLabel="Search messages" onPress={() => setSearchVisible((current) => !current)} style={styles.headerAction}><Feather color="#D8B26A" name={searchVisible ? "x" : "search"} size={18} /></Pressable>
          <View style={[styles.liveChip, connected && styles.liveChipConnected]}><View style={[styles.liveDot, connected && styles.liveDotConnected]} /><Text style={[styles.liveText, connected && styles.liveTextConnected]}>{connected ? "LIVE" : "SYNC"}</Text></View>
        </View>

        {searchVisible ? <View style={styles.searchBar}><Feather color="#7D8A84" name="search" size={16} /><TextInput accessibilityLabel="Search this conversation" onChangeText={setSearchQuery} onSubmitEditing={() => void loadMessages(false, searchQuery)} placeholder="Search this conversation" placeholderTextColor="#66736D" returnKeyType="search" style={styles.searchInput} value={searchQuery} /><Pressable onPress={() => { setSearchQuery(""); void loadMessages(); }}><Text style={styles.searchClear}>Clear</Text></Pressable></View> : null}

        {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}

        {loading ? <View style={styles.loading}><ActivityIndicator color="#D8B26A" /><Text style={styles.loadingText}>Loading secure conversation…</Text></View> : (
          <FlatList
            contentContainerStyle={messages.length ? styles.messageList : styles.emptyList}
            data={messages}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={<View style={styles.empty}><Feather color="#D8B26A" name="message-circle" size={29} /><Text style={styles.emptyTitle}>Start the conversation</Text><Text style={styles.emptyBody}>Messages appear here instantly across web and mobile.</Text></View>}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            ref={listRef}
            renderItem={({ item }) => {
              const mine = item.senderId === account?.id;
              const parent = item.replyToMessageId ? messageById.get(item.replyToMessageId) : null;
              const delivery = item.delivery?.state || (item.id.startsWith("pending:") ? "PENDING" : "DELIVERED");
              return <Pressable delayLongPress={350} onLongPress={() => showMessageActions(item)} style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther, delivery === "PENDING" && styles.bubblePending]}>
                {!mine && conversation.type === "GROUP" ? <Text style={styles.senderName}>{item.sender?.name || "Colleague"}</Text> : null}
                {parent ? <View style={styles.quote}><Text numberOfLines={2} style={styles.quoteText}>{parent.sender?.name || (parent.senderId === account?.id ? "You" : "Colleague")}: {parent.text || "Attachment"}</Text></View> : null}
                {item.forwardedFromMessageId ? <View style={styles.forwarded}><Feather color="#9BA8A1" name="corner-up-right" size={11} /><Text style={styles.forwardedText}>Forwarded</Text></View> : null}
                {item.kind === "CALL" && item.call ? <View style={styles.callHistory}><View style={styles.callHistoryIcon}><Feather color="#F2D089" name={item.call.status === "MISSED" ? "phone-missed" : item.call.status === "COMPLETED" ? "phone-call" : "phone-off"} size={18} /></View><View style={styles.callHistoryCopy}><Text style={styles.callHistoryTitle}>{item.call.status === "MISSED" ? "Missed audio call" : item.call.status === "DECLINED" ? "Audio call declined" : item.call.status === "CANCELLED" ? "Audio call cancelled" : "Audio call"}</Text><Text style={styles.callHistoryMeta}>{item.call.status === "COMPLETED" ? `Duration ${formatCallDuration(item.call.durationSeconds)}` : "Tap the call button above to reconnect"}</Text></View></View> : item.text ? <Text style={[styles.messageText, mine && styles.messageTextMine]}>{item.text}</Text> : null}
                {item.attachments?.map((attachment) => attachment.mimeType.startsWith("image/") && accessToken ? <AuthenticatedImage cacheKey={attachment.id} key={attachment.id} path={`/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`} resizeMode="cover" style={styles.messageImage} /> : attachment.mimeType.startsWith("video/") && accessToken ? <VideoAttachment accessToken={accessToken} attachment={attachment} key={attachment.id} /> : attachment.mimeType.startsWith("audio/") && accessToken ? <VoiceAttachment accessToken={accessToken} attachment={attachment} key={attachment.id} /> : <View key={attachment.id} style={styles.fileAttachment}><Feather color="#D8B26A" name="paperclip" size={15} /><Text style={styles.fileName}>{attachment.filename}</Text></View>)}
                <View style={styles.messageMeta}><Text style={[styles.messageTime, mine && styles.messageTimeMine]}>{messageTime(item.createdAt)}</Text>{mine ? <><Feather color={delivery === "PENDING" ? "#819089" : "#9FD5B9"} name={delivery === "PENDING" ? "clock" : delivery === "READ" ? "check-circle" : "check"} size={13} /><Text style={styles.deliveryText}>{delivery === "PENDING" ? "Saved" : delivery === "READ" ? conversation.type === "GROUP" ? `Read ${item.delivery?.readByCount || 1}/${item.delivery?.recipientCount || 1}` : "Read" : "Delivered"}</Text></> : null}</View>
              </Pressable>;
            }}
            showsVerticalScrollIndicator={false}
          />
        )}

        {replyingTo ? <View style={styles.replyPreview}><Feather color="#D8B26A" name="corner-up-left" size={17} /><View style={styles.replyCopy}><Text style={styles.replyLabel}>Replying to {replyingTo.senderId === account?.id ? "your message" : replyingTo.sender?.name || "message"}</Text><Text numberOfLines={1} style={styles.replyText}>{replyingTo.text || "Attachment"}</Text></View><Pressable accessibilityLabel="Cancel reply" onPress={() => setReplyingTo(null)}><Feather color="#7F8C86" name="x" size={20} /></Pressable></View> : null}
        {pendingAttachments.length ? <View style={styles.pendingAttachments}>{pendingAttachments.map((attachment) => <View key={attachment.id} style={styles.pendingAttachment}><Feather color="#D8B26A" name={attachment.mimeType.startsWith("audio/") ? "mic" : attachment.mimeType.startsWith("video/") ? "video" : "image"} size={14} /><Text numberOfLines={1} style={styles.pendingAttachmentName}>{attachment.mimeType.startsWith("audio/") ? "Voice message ready" : attachment.filename}</Text><Pressable onPress={() => setPendingAttachments((current) => current.filter((item) => item.id !== attachment.id))}><Feather color="#8B9892" name="x" size={16} /></Pressable></View>)}</View> : null}
        {recorderState.isRecording ? <View style={styles.recordingBar}><View style={styles.recordingDot} /><Text style={styles.recordingText}>Recording voice message · {Math.floor(recorderState.durationMillis / 1000)}s</Text><Text style={styles.recordingStop}>Tap mic to finish</Text></View> : null}

        {checkedIn ? <>
          <View style={styles.composer}>
            <Pressable accessibilityLabel="Attach photo or video" disabled={uploading} onPress={() => void chooseAttachment()} style={styles.attachButton}>{uploading ? <ActivityIndicator color="#D8B26A" size="small" /> : <Feather color="#D8B26A" name="paperclip" size={20} />}</Pressable>
            <Pressable accessibilityLabel={recorderState.isRecording ? "Finish voice message" : "Record voice message"} disabled={uploading} onPress={() => void toggleRecording()} style={[styles.voiceButton, recorderState.isRecording && styles.voiceButtonActive]}><Feather color={recorderState.isRecording ? "#F4F1E9" : "#D8B26A"} name={recorderState.isRecording ? "square" : "mic"} size={18} /></Pressable>
            <TextInput
              accessibilityLabel="Message"
              maxLength={5000}
              multiline
              onChangeText={onTextChange}
              placeholder="Write a message…"
              placeholderTextColor="#66736D"
              style={styles.input}
              value={text}
            />
            <Pressable accessibilityLabel="Send message" disabled={sending || (!text.trim() && pendingAttachments.length === 0)} onPress={() => void send()} style={[styles.sendButton, (sending || (!text.trim() && pendingAttachments.length === 0)) && styles.sendButtonDisabled]}>{sending ? <ActivityIndicator color="#07120F" size="small" /> : <Feather color="#07120F" name="send" size={19} />}</Pressable>
          </View>
          <View style={styles.hintRow}><Feather color="#66736D" name="corner-up-left" size={11} /><Text style={styles.hint}>Long-press a message to reply</Text></View>
        </> : <Pressable accessibilityLabel="Check in to enable messaging" onPress={showCheckInRequired} style={styles.lockedComposer}>
          <View style={styles.lockedIcon}><Feather color="#D8B26A" name="lock" size={18} /></View>
          <View style={styles.lockedCopy}><Text style={styles.lockedTitle}>Check in to message</Text><Text style={styles.lockedText}>Messaging is available during an active work session.</Text></View>
          <Feather color="#7D8A84" name="chevron-right" size={20} />
        </Pressable>}

        <Modal animationType="fade" onRequestClose={() => setForwardingMessage(null)} transparent visible={Boolean(forwardingMessage)}>
          <View style={styles.modalShade}><View style={styles.forwardSheet}><View style={styles.forwardHeader}><View><Text style={styles.forwardKicker}>FORWARD MESSAGE</Text><Text style={styles.forwardTitle}>Choose a conversation</Text></View><Pressable accessibilityLabel="Close forward menu" onPress={() => setForwardingMessage(null)}><Feather color="#9AA69F" name="x" size={21} /></Pressable></View>{forwardTargets.length ? forwardTargets.map((target) => <Pressable disabled={forwardBusy} key={target.id} onPress={() => void forwardTo(target)} style={styles.forwardTarget}><View style={styles.forwardAvatar}><Feather color="#D8B26A" name={target.type === "GROUP" ? "users" : "user"} size={16} /></View><Text numberOfLines={1} style={styles.forwardTargetText}>{target.name || target.members?.filter((member) => member.id !== account?.id).map((member) => member.name).join(", ") || "Direct chat"}</Text><Feather color="#718079" name="chevron-right" size={18} /></Pressable>) : <Text style={styles.forwardEmpty}>No other conversations are available.</Text>}</View></View>
        </Modal>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function VoiceAttachment({ attachment, accessToken }: { attachment: ChatAttachment; accessToken: string }) {
  const player = useAudioPlayer(undefined, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const [ready, setReady] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [playbackError, setPlaybackError] = useState("");
  useEffect(() => {
    let active = true;
    const prepare = async () => {
      try {
        setReady(false);
        setPlaybackError("");
        const destination = new File(Paths.cache, `harrington-voice-${attachment.id}.m4a`);
        if (!destination.exists) {
          await File.downloadFileAsync(
            `${ENV.BASE_URL}/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`,
            destination,
            { headers: { Authorization: `Bearer ${accessToken}` }, idempotent: true },
          );
        }
        if (!active) return;
        player.replace({ uri: destination.uri, name: attachment.filename });
        setReady(true);
      } catch {
        if (active) setPlaybackError("Could not load · tap to retry");
      }
    };
    void prepare();
    return () => {
      active = false;
    };
  }, [accessToken, attachment.filename, attachment.id, player, reloadKey]);
  useEffect(() => {
    setPlaybackError(status.error ? "Could not play · tap to retry" : "");
  }, [status.error]);
  const duration = status.duration > 0
    ? `${Math.floor(status.duration / 60)}:${String(Math.floor(status.duration % 60)).padStart(2, "0")}`
    : !ready || status.isBuffering ? "Loading voice…" : "Voice message";
  const toggle = async () => {
    try {
      setPlaybackError("");
      if (!ready) {
        setReloadKey((value) => value + 1);
        return;
      }
      if (status.playing) player.pause();
      else {
        await setAudioModeAsync(PLAYBACK_AUDIO_MODE);
        if (status.didJustFinish) await player.seekTo(0);
        player.play();
      }
    } catch {
      setPlaybackError("Could not play · tap to retry");
    }
  };
  return <Pressable accessibilityLabel={status.playing ? "Pause voice message" : "Play voice message"} disabled={!ready && !playbackError} onPress={() => void toggle()} style={styles.voiceAttachment}><View style={styles.voicePlay}>{(!ready || status.isBuffering) && !status.playing ? <ActivityIndicator color="#07120F" size="small" /> : <Feather color="#07120F" name={status.playing ? "pause" : "play"} size={15} />}</View><View style={styles.voiceCopy}><View style={styles.voiceWave}><View style={[styles.voiceProgress, { width: status.duration > 0 ? `${Math.min(100, (status.currentTime / status.duration) * 100)}%` : "0%" }]} /></View><Text style={[styles.voiceDuration, playbackError && styles.voiceError]}>{playbackError || duration}</Text></View></Pressable>;
}

function VideoAttachment({ attachment, accessToken }: { attachment: ChatAttachment; accessToken: string }) {
  const source = useMemo(() => ({
    uri: `${ENV.BASE_URL}/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`,
    headers: { Authorization: `Bearer ${accessToken}` },
    contentType: "progressive" as const,
    metadata: { title: attachment.filename },
  }), [accessToken, attachment.filename, attachment.id]);
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
  });
  return <View style={styles.videoAttachment}><VideoView contentFit="contain" nativeControls player={player} style={styles.messageVideo} surfaceType="textureView" /><View style={styles.videoCaption}><Feather color="#D8B26A" name="video" size={13} /><Text numberOfLines={1} style={styles.videoName}>{attachment.filename}</Text></View></View>;
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 },
  shell: { flex: 1 },
  header: { alignItems: "center", borderBottomColor: "rgba(216,178,106,0.18)", borderBottomWidth: 1, flexDirection: "row", gap: 11, minHeight: 76, paddingHorizontal: 14 },
  backButton: { alignItems: "center", height: 44, justifyContent: "center", width: 38 },
  headerAvatar: { alignItems: "center", backgroundColor: "#123A2D", borderRadius: 22, height: 44, justifyContent: "center", width: 44 },
  headerInitials: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 12 },
  headerPresence: { backgroundColor: "#69756F", borderColor: "#07120F", borderRadius: 5, borderWidth: 2, bottom: -1, height: 10, position: "absolute", right: -1, width: 10 },
  headerPresenceLive: { backgroundColor: "#53A97C" },
  headerCopy: { flex: 1 },
  headerTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 16 },
  headerStatus: { color: "#95A19C", fontFamily: fonts.regular, fontSize: 11, marginTop: 3 },
  headerAction: { alignItems: "center", borderRadius: 17, height: 34, justifyContent: "center", width: 34 },
  callButton: { alignItems: "center", backgroundColor: "rgba(216,178,106,0.10)", borderColor: "rgba(216,178,106,0.22)", borderRadius: 17, borderWidth: 1, height: 34, justifyContent: "center", width: 34 },
  liveChip: { alignItems: "center", backgroundColor: "#16211D", borderRadius: 999, flexDirection: "row", gap: 5, paddingHorizontal: 8, paddingVertical: 6 },
  liveChipConnected: { backgroundColor: "#103C2D" },
  liveDot: { backgroundColor: "#6F7A75", borderRadius: 3, height: 6, width: 6 },
  liveDotConnected: { backgroundColor: "#53A97C" },
  liveText: { color: "#8E9A95", fontFamily: fonts.bold, fontSize: 9, letterSpacing: 0.6 },
  liveTextConnected: { color: "#9FD5B9" },
  searchBar: { alignItems: "center", backgroundColor: "#0E1C17", borderBottomColor: "rgba(216,178,106,0.16)", borderBottomWidth: 1, flexDirection: "row", gap: 9, minHeight: 50, paddingHorizontal: 16 },
  searchInput: { color: "#F4F1E9", flex: 1, fontFamily: fonts.regular, fontSize: 12, minHeight: 42 },
  searchClear: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10 },
  error: { backgroundColor: "#341C1A", borderBottomColor: "rgba(181,70,60,0.45)", borderBottomWidth: 1, paddingHorizontal: 16, paddingVertical: 10 },
  errorText: { color: "#F2C9C4", fontFamily: fonts.medium, fontSize: 12, lineHeight: 18 },
  loading: { alignItems: "center", flex: 1, gap: 10, justifyContent: "center" },
  loadingText: { color: "#8E9A95", fontFamily: fonts.regular, fontSize: 12 },
  messageList: { gap: 8, padding: 16, paddingBottom: 24, paddingTop: 22 },
  emptyList: { flexGrow: 1 },
  empty: { alignItems: "center", flex: 1, gap: 9, justifyContent: "center", padding: 24 },
  emptyTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 20 },
  emptyBody: { color: "#8E9A95", fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, textAlign: "center" },
  bubble: { maxWidth: "83%", padding: 12 },
  bubbleMine: { alignSelf: "flex-end", backgroundColor: "#0F583E", borderColor: "rgba(216,178,106,0.24)", borderRadius: 18, borderTopRightRadius: 5, borderWidth: 1 },
  bubbleOther: { alignSelf: "flex-start", backgroundColor: "#14211D", borderColor: "rgba(255,255,255,0.08)", borderRadius: 18, borderTopLeftRadius: 5, borderWidth: 1 },
  bubblePending: { opacity: 0.78 },
  senderName: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 11, marginBottom: 5 },
  quote: { backgroundColor: "rgba(0,0,0,0.16)", borderLeftColor: "#D8B26A", borderLeftWidth: 2, borderRadius: 7, marginBottom: 7, padding: 7 },
  quoteText: { color: "#AEB8B3", fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 },
  forwarded: { alignItems: "center", flexDirection: "row", gap: 4, marginBottom: 5 },
  forwardedText: { color: "#9BA8A1", fontFamily: fonts.medium, fontSize: 10 },
  messageText: { color: "#E4E8E5", fontFamily: fonts.regular, fontSize: 13, lineHeight: 20 },
  messageTextMine: { color: "#F5F2EA" },
  callHistory: { alignItems: "center", flexDirection: "row", gap: 10, minWidth: 205, paddingVertical: 2 },
  callHistoryIcon: { alignItems: "center", backgroundColor: "rgba(216,178,106,0.12)", borderRadius: 19, height: 38, justifyContent: "center", width: 38 },
  callHistoryCopy: { flex: 1 },
  callHistoryTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  callHistoryMeta: { color: "#98A49E", fontFamily: fonts.regular, fontSize: 9, lineHeight: 13, marginTop: 3 },
  messageMeta: { alignItems: "center", alignSelf: "flex-end", flexDirection: "row", gap: 4, marginTop: 7 },
  messageTime: { color: "#80908A", fontFamily: fonts.regular, fontSize: 10 },
  messageTimeMine: { color: "#A8C7B7" },
  deliveryText: { color: "#A8C7B7", fontFamily: fonts.medium, fontSize: 9 },
  messageImage: { borderRadius: 11, height: 170, marginTop: 8, width: 220 },
  videoAttachment: { backgroundColor: "#08120F", borderRadius: 11, marginTop: 8, overflow: "hidden", width: 240 },
  messageVideo: { height: 170, width: "100%" },
  videoCaption: { alignItems: "center", flexDirection: "row", gap: 6, paddingHorizontal: 10, paddingVertical: 7 },
  videoName: { color: "#BEC8C3", flex: 1, fontFamily: fonts.medium, fontSize: 10 },
  fileAttachment: { alignItems: "center", flexDirection: "row", gap: 7, marginTop: 8 },
  fileName: { color: "#D8B26A", flex: 1, fontFamily: fonts.medium, fontSize: 12 },
  voiceAttachment: { alignItems: "center", backgroundColor: "rgba(0,0,0,0.14)", borderRadius: 12, flexDirection: "row", gap: 9, marginTop: 8, minWidth: 210, padding: 9 },
  voicePlay: { alignItems: "center", backgroundColor: "#D8B26A", borderRadius: 17, height: 34, justifyContent: "center", width: 34 },
  voiceCopy: { flex: 1 },
  voiceWave: { backgroundColor: "rgba(244,241,233,0.15)", borderRadius: 2, height: 4, overflow: "hidden" },
  voiceProgress: { backgroundColor: "#D8B26A", height: "100%" },
  voiceDuration: { color: "#AAB5AF", fontFamily: fonts.medium, fontSize: 9, marginTop: 5 },
  voiceError: { color: "#E9A29A" },
  replyPreview: { alignItems: "center", backgroundColor: "#101D19", borderTopColor: "rgba(216,178,106,0.18)", borderTopWidth: 1, flexDirection: "row", gap: 10, paddingHorizontal: 15, paddingVertical: 9 },
  replyCopy: { flex: 1 },
  replyLabel: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 11 },
  replyText: { color: "#8E9A95", fontFamily: fonts.regular, fontSize: 11, marginTop: 2 },
  pendingAttachments: { backgroundColor: "#101D19", flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingTop: 8 },
  pendingAttachment: { alignItems: "center", backgroundColor: "#172823", borderRadius: 10, flexDirection: "row", gap: 6, maxWidth: 210, paddingHorizontal: 9, paddingVertical: 7 },
  pendingAttachmentName: { color: "#B7C0BC", flexShrink: 1, fontFamily: fonts.medium, fontSize: 11 },
  composer: { alignItems: "flex-end", backgroundColor: "#0B1713", borderTopColor: "rgba(216,178,106,0.18)", borderTopWidth: 1, flexDirection: "row", gap: 9, paddingHorizontal: 12, paddingTop: 10 },
  attachButton: { alignItems: "center", borderColor: "rgba(216,178,106,0.35)", borderRadius: 21, borderWidth: 1, height: 42, justifyContent: "center", width: 42 },
  voiceButton: { alignItems: "center", borderColor: "rgba(216,178,106,0.35)", borderRadius: 21, borderWidth: 1, height: 42, justifyContent: "center", width: 42 },
  voiceButtonActive: { backgroundColor: "#A8473D", borderColor: "#D36B61" },
  input: { backgroundColor: "#15221E", borderColor: "rgba(255,255,255,0.08)", borderRadius: 19, borderWidth: 1, color: "#F4F1E9", flex: 1, fontFamily: fonts.regular, fontSize: 13, maxHeight: 110, minHeight: 44, paddingHorizontal: 14, paddingVertical: 10 },
  sendButton: { alignItems: "center", backgroundColor: "#D8B26A", borderRadius: 22, height: 44, justifyContent: "center", width: 44 },
  sendButtonDisabled: { opacity: 0.35 },
  hintRow: { alignItems: "center", backgroundColor: "#0B1713", flexDirection: "row", gap: 5, justifyContent: "center", paddingBottom: 6, paddingTop: 4 },
  hint: { color: "#7E8D87", fontFamily: fonts.regular, fontSize: 10, textAlign: "center" },
  recordingBar: { alignItems: "center", backgroundColor: "#271817", flexDirection: "row", gap: 8, minHeight: 34, paddingHorizontal: 15 },
  recordingDot: { backgroundColor: "#E06D62", borderRadius: 4, height: 8, width: 8 },
  recordingText: { color: "#F0CEC9", flex: 1, fontFamily: fonts.medium, fontSize: 10 },
  recordingStop: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 9 },
  lockedComposer: { alignItems: "center", backgroundColor: "#0B1713", borderTopColor: "rgba(216,178,106,0.18)", borderTopWidth: 1, flexDirection: "row", gap: 11, minHeight: 76, paddingHorizontal: 15, paddingVertical: 11 },
  lockedIcon: { alignItems: "center", backgroundColor: "#173129", borderColor: "rgba(216,178,106,0.28)", borderRadius: 20, borderWidth: 1, height: 40, justifyContent: "center", width: 40 },
  lockedCopy: { flex: 1 },
  lockedTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  lockedText: { color: "#8E9A95", fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, marginTop: 3 },
  modalShade: { backgroundColor: "rgba(0,0,0,0.62)", flex: 1, justifyContent: "flex-end" },
  forwardSheet: { backgroundColor: "#0C1A15", borderTopColor: "rgba(216,178,106,0.28)", borderTopLeftRadius: 22, borderTopRightRadius: 22, borderTopWidth: 1, maxHeight: "72%", padding: 18, paddingBottom: 30 },
  forwardHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 12 },
  forwardKicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 9, letterSpacing: 1.2 },
  forwardTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 17, marginTop: 3 },
  forwardTarget: { alignItems: "center", borderBottomColor: "rgba(255,255,255,0.08)", borderBottomWidth: 1, flexDirection: "row", gap: 10, minHeight: 58 },
  forwardAvatar: { alignItems: "center", backgroundColor: "#173128", borderRadius: 19, height: 38, justifyContent: "center", width: 38 },
  forwardTargetText: { color: "#E8EAE7", flex: 1, fontFamily: fonts.medium, fontSize: 12 },
  forwardEmpty: { color: "#8E9A95", fontFamily: fonts.regular, fontSize: 12, paddingVertical: 28, textAlign: "center" },
});
