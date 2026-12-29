import Feather from "@expo/vector-icons/Feather";
import * as ImagePicker from "expo-image-picker";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Animated, BackHandler, Clipboard, FlatList, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View, type ListRenderItem, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { refresh as refreshSession } from "../api/auth";
import { userFacingError } from "../api/client";
import { prepareImageForUpload, type NativeUploadFile } from "../api/uploads";
import { Session } from "../auth/session";
import { useCall } from "../calls/CallProvider";
import { Avatar } from "../chat/components/Avatar";
import { Composer } from "../chat/components/Composer";
import { ForwardSheet } from "../chat/components/ForwardSheet";
import { MediaViewer } from "../chat/components/MediaViewer";
import { MessageBubble, type BubbleActions, type Place } from "../chat/components/MessageBubble";
import { MessageMenu, type MenuItem } from "../chat/components/MessageMenu";
import { TypingDots } from "../chat/components/TypingDots";
import { voiceSource } from "../chat/components/VoiceMessage";
import { discardChatMessage, onSendProblem, retryChatMessage, sendChatMessage } from "../chat/outbox";
import { setOpenChat } from "../chat/unread";
import { buildTimeline, clockTime, dayLabel, type TimelineRow } from "../chat/timeline";
import type { ChatAttachment, ChatMessage } from "../chat/types";
import { useChatRoom } from "../chat/useChatRoom";
import { useVoiceRecorder, type VoiceDraft } from "../chat/useVoiceRecorder";
import { setNextVoice, stopVoice } from "../chat/voicePlayer";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";

type Props = NativeStackScreenProps<RootStackParamList, "ChatRoom">;

const NOTICE_MS = 4_500;
const MAX_FILES = 10;
/** Scrolled this far up, the button back to the newest message appears. */
const AWAY_FROM_END = 260;
const FAR_FROM_END = 2_400;
const MARK_MS = 1_300;
/** A tap on a reply looks this many pages back for its message. */
const PAGES_BACK = 6;

const audioOf = (message: ChatMessage | undefined) => message?.attachments?.find((attachment) => attachment.mimeType.startsWith("audio/"));

export function ChatRoomScreen({ navigation, route }: Props) {
  const c = useTheme();
  const styles = useStyles();
  const { startCall, phase: callPhase } = useCall();
  const checkedIn = useAppStore((state) => state.attendanceCheckedIn);
  const [notice, setNotice] = useState("");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<NativeUploadFile[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [selected, setSelected] = useState<{ message: ChatMessage; place: Place } | null>(null);
  const [viewing, setViewing] = useState<ChatAttachment | null>(null);
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null);
  const [marked, setMarked] = useState("");
  const reveal = useRef(new Animated.Value(0)).current;
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<ChatMessage[] | null>(null);
  const [away, setAway] = useState(false);
  const [newBelow, setNewBelow] = useState(0);
  const listRef = useRef<FlatList<TimelineRow>>(null);
  const awayRef = useRef(false);

  const room = useChatRoom(route.params.conversation, setNotice);
  const { accountId, conversation, members, messages, loaded, loadOlder, search, typingUserIds, onlineUserIds, offline, canReact, react } = room;
  const voice = useVoiceRecorder(setNotice);

  const group = conversation.type === "GROUP";
  const peer = group ? null : members.find((member) => member.id !== accountId) ?? null;
  const title = conversation.name || peer?.name || "Direct chat";
  const typing = typingUserIds.length > 0;
  const status = typing ? group ? `${members.find((member) => member.id === typingUserIds[0])?.name.split(/\s+/)[0] || "Someone"} is typing…` : "typing…"
    : offline ? "Connecting…"
      : group ? `${members.length} members`
        : peer && onlineUserIds.has(peer.id) ? "Active now" : peer?.designation || "Offline";

  useEffect(() => { setOpenChat(conversation.id); return () => setOpenChat(null); }, [conversation.id]);

  const rows = useMemo(() => buildTimeline(found ?? messages), [found, messages]);
  const byId = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  // Forwarded messages too, whichever chat they went to.
  useEffect(() => onSendProblem((problem) => setNotice(problem.message)), []);

  // A call takes the microphone and the speaker: playing stops, and what was
  // being recorded waits for review.
  const { finish: finishRecording } = voice;
  useEffect(() => {
    if (callPhase === "idle") return;
    stopVoice();
    void finishRecording();
  }, [callPhase, finishRecording]);
  useEffect(() => stopVoice, []);
  useEffect(() => {
    setNextVoice((id) => {
      const index = messages.findIndex((message) => audioOf(message)?.id === id);
      const next = messages[index + 1];
      const audio = index >= 0 && next?.senderId === messages[index]?.senderId ? audioOf(next) : undefined;
      return audio ? voiceSource(audio) : null;
    });
    return () => setNextVoice(null);
  }, [messages]);

  useEffect(() => {
    const clean = query.trim();
    if (!searching || !clean) { setFound(null); return; }
    let current = true;
    const timer = setTimeout(() => void search(clean)
      .then((result) => { if (current) setFound(result); })
      .catch((reason) => { if (current) setNotice(userFacingError(reason, "Search is not available right now.")); }), 350);
    return () => { current = false; clearTimeout(timer); };
  }, [query, search, searching]);

  const newestId = messages[messages.length - 1]?.id;
  const newestIsMine = messages[messages.length - 1]?.senderId === accountId;
  const seenNewest = useRef(newestId);
  useEffect(() => {
    if (!newestId || newestId === seenNewest.current) return;
    seenNewest.current = newestId;
    if (awayRef.current && !newestIsMine) setNewBelow((count) => count + 1);
  }, [newestId, newestIsMine]);

  const toNewest = useCallback(() => {
    setNewBelow(0);
    listRef.current?.scrollToOffset({ animated: true, offset: 0 });
  }, []);
  const offset = useRef(0);
  const jumpToNewest = () => {
    if (offset.current > FAR_FROM_END) listRef.current?.scrollToOffset({ animated: false, offset: AWAY_FROM_END * 2 });
    toNewest();
  };
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
    const next = offset.current > AWAY_FROM_END;
    if (next === awayRef.current) return;
    awayRef.current = next;
    setAway(next);
    if (!next) setNewBelow(0);
  };

  const askCheckIn = () => Alert.alert("Check in first", "Messages open when your work session starts.", [
    { text: "Not now", style: "cancel" },
    { text: "Go to Home", onPress: () => navigation.navigate("Home") },
  ]);

  const post = (message: string, attached: NativeUploadFile[]) => {
    sendChatMessage({ conversationId: conversation.id, senderId: accountId, recipientCount: room.recipientCount, text: message, replyToMessageId: replyingTo?.id ?? null, files: attached });
    setReplyingTo(null);
    toNewest();
  };
  const send = () => {
    if (!checkedIn) { askCheckIn(); return; }
    if (!text.trim() && !files.length) return;
    post(text.trim(), files);
    setText("");
    setFiles([]);
    room.stopTyping();
  };
  const sendVoice = (draft: VoiceDraft) => {
    if (!checkedIn) { askCheckIn(); return; }
    post("", [{ uri: draft.uri, name: draft.name, type: "audio/mp4" }]);
  };

  const attach = async () => {
    const selection = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 1, selectionLimit: 1 });
    const picked = selection.canceled ? null : selection.assets[0];
    if (!picked) return;
    if (files.length >= MAX_FILES) { setNotice(`You can send up to ${MAX_FILES} files at once.`); return; }
    const isVideo = picked.type === "video" || picked.mimeType?.startsWith("video/");
    const megabytes = isVideo ? 25 : 10;
    if (picked.fileSize && picked.fileSize > megabytes * 1024 * 1024) { setNotice(`Choose a ${isVideo ? "video" : "photo"} of ${megabytes} MB or less.`); return; }
    if (isVideo && picked.mimeType !== "video/mp4" && !picked.fileName?.toLowerCase().endsWith(".mp4")) { setNotice("Choose an MP4 video so it plays on every phone."); return; }
    setAttaching(true);
    try {
      const file = isVideo
        ? { uri: picked.uri, name: picked.fileName?.toLowerCase().endsWith(".mp4") ? picked.fileName : `chat-video-${Date.now()}.mp4`, type: "video/mp4" }
        : await prepareImageForUpload(picked, { prefix: "chat", maxDimension: 1920, quality: 0.8 });
      setFiles((current) => [...current, file]);
    } catch (reason) {
      setNotice(userFacingError(reason, "This file could not be attached. Please try another one."));
    } finally {
      setAttaching(false);
    }
  };

  // A tap on a reply: goes to the message it answers, loading older ones when needed.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const loadOlderRef = useRef(loadOlder);
  loadOlderRef.current = loadOlder;
  const jump = useCallback(async (id: string) => {
    const find = () => rowsRef.current.findIndex((row) => row.message.id === id);
    for (let page = 0; page < PAGES_BACK && find() < 0; page += 1) {
      await loadOlderRef.current();
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    const index = find();
    if (index < 0) { setNotice("That message is too far back to show here."); return; }
    listRef.current?.scrollToIndex({ animated: true, index, viewPosition: 0.5 });
    setMarked(id);
  }, []);
  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => setMarked(""), MARK_MS);
    return () => clearTimeout(timer);
  }, [marked]);
  // Rows far away have no height yet: go near them first, then to the exact one.
  const onScrollFailed = ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
    listRef.current?.scrollToOffset({ animated: false, offset: index * averageItemLength });
    setTimeout(() => listRef.current?.scrollToIndex({ animated: true, index, viewPosition: 0.5 }), 120);
  };

  // Bubbles redraw only when their own message changes, so these stay the same object.
  const callBack = useRef(() => undefined as void);
  callBack.current = () => void startCall(conversation);
  const actions = useMemo<BubbleActions>(() => ({
    open: (message, place) => setSelected({ message, place }),
    reply: setReplyingTo,
    share: setForwarding,
    jump: (id) => void jump(id),
    like: canReact && checkedIn ? (message) => void react(message, "❤️") : null,
    retry: (message) => { if (message.clientMutationId) retryChatMessage(message.clientMutationId); },
    callBack: () => callBack.current(),
    view: (attachment) => {
      stopVoice();
      void (Session.isFresh() ? Promise.resolve(true) : refreshSession()).catch(() => false).then(() => setViewing(attachment));
    },
  }), [canReact, checkedIn, jump, react]);
  const renderItem = useCallback<ListRenderItem<TimelineRow>>(({ item, index }) => (
    <MessageBubble accountId={accountId} actions={actions} group={group} marked={marked === item.message.id} newest={index === 0} parent={item.message.replyToMessageId ? byId.get(item.message.replyToMessageId) ?? null : null} reveal={reveal} row={item} />
  ), [accountId, actions, byId, group, marked, reveal]);

  const closeSearch = () => { setSearching(false); setQuery(""); };
  useEffect(() => {
    if (!searching) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => { closeSearch(); return true; });
    return () => back.remove();
  }, [searching]);
  const chosen = selected?.message ?? null;
  const menu = useMemo<MenuItem[]>(() => {
    if (!chosen) return [];
    const item = (icon: MenuItem["icon"], label: string, run: () => void, danger = false): MenuItem => ({ icon, label, danger, onPress: () => { setSelected(null); run(); } });
    const copy = chosen.text ? [item("copy", "Copy", () => { Clipboard.setString(chosen.text); setNotice("Copied."); })] : [];
    if (chosen.id.startsWith("pending:")) {
      return chosen.delivery?.state === "FAILED"
        ? [item("refresh-cw", "Try again", () => actions.retry(chosen)), ...copy, item("trash-2", "Delete", () => { if (chosen.clientMutationId) discardChatMessage(chosen.clientMutationId); }, true)]
        : copy;
    }
    if (chosen.kind === "CALL") return [item("phone", "Call again", () => callBack.current())];
    return [
      ...(checkedIn ? [item("corner-up-left", "Reply", () => setReplyingTo(chosen))] : []),
      ...(checkedIn && (chosen.text || chosen.attachments?.length) ? [item("send", "Forward", () => setForwarding(chosen))] : []),
      ...copy,
    ];
  }, [actions, checkedIn, chosen]);
  const menuNote = (message: ChatMessage) => {
    const day = dayLabel(new Date(message.createdAt), new Date());
    const who = Object.entries(message.reactions ?? {}).map(([id, emoji]) => `${emoji} ${id === accountId ? "You" : members.find((member) => member.id === id)?.name.split(/\s+/)[0] || "Colleague"}`);
    // In a chat of two it is plain who reacted; the time says more.
    if (group && who.length) return who.join("  ");
    const seen = message.senderId === accountId && message.delivery?.state === "READ" ? group ? `, seen by ${message.delivery.readByCount} of ${message.delivery.recipientCount}` : ", seen" : "";
    return `${day}, ${clockTime(message.createdAt)}${seen}`;
  };

  return (
    <SafeAreaView edges={["top", "left", "right", "bottom"]} style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.shell}>
        {searching ? (
          <View style={styles.header}>
            <Pressable accessibilityLabel="Close search" accessibilityRole="button" hitSlop={8} onPress={closeSearch} style={styles.headerButton}><Feather color={c.text} name="arrow-left" size={23} /></Pressable>
            <TextInput accessibilityLabel="Search this conversation" autoFocus onChangeText={setQuery} placeholder="Search this conversation" placeholderTextColor={c.muted} returnKeyType="search" style={styles.searchInput} value={query} />
            {query ? <Pressable accessibilityLabel="Clear search" accessibilityRole="button" hitSlop={8} onPress={() => setQuery("")} style={styles.headerButton}><Feather color={c.muted} name="x" size={20} /></Pressable> : null}
          </View>
        ) : (
          <View style={styles.header}>
            <Pressable accessibilityLabel="Back to chats" accessibilityRole="button" hitSlop={8} onPress={() => navigation.goBack()} style={styles.headerButton}><Feather color={c.text} name="arrow-left" size={23} /></Pressable>
            <Avatar group={group} name={title} online={Boolean(peer && onlineUserIds.has(peer.id))} photoKey={peer?.photoKey} size={38} />
            <View style={styles.headerCopy}>
              <Text numberOfLines={1} style={styles.headerTitle}>{title}</Text>
              <Text numberOfLines={1} style={styles.headerStatus}>{status}</Text>
            </View>
            <Pressable accessibilityLabel="Search messages" accessibilityRole="button" hitSlop={4} onPress={() => setSearching(true)} style={styles.headerButton}><Feather color={c.text} name="search" size={21} /></Pressable>
            <Pressable accessibilityLabel={`Audio call ${title}`} accessibilityRole="button" hitSlop={4} onPress={() => void startCall(conversation)} style={styles.headerButton}><Feather color={c.text} name="phone" size={21} /></Pressable>
          </View>
        )}

        <View style={styles.shell}>
          {!loaded && !messages.length ? <ActivityIndicator color={c.ink} style={styles.center} /> : rows.length ? (
            <FlatList
              contentContainerStyle={styles.list}
              data={rows}
              initialNumToRender={14}
              inverted
              keyboardShouldPersistTaps="handled"
              keyExtractor={(item) => item.message.clientMutationId || item.message.id}
              ListHeaderComponent={typing && !found ? <TypingDots person={members.find((member) => member.id === typingUserIds[0]) ?? null} /> : null}
              maintainVisibleContentPosition={{ autoscrollToTopThreshold: 120, minIndexForVisible: 0 }}
              maxToRenderPerBatch={12}
              onEndReached={() => { if (!found) void loadOlder(); }}
              onEndReachedThreshold={0.6}
              onScroll={onScroll}
              onScrollToIndexFailed={onScrollFailed}
              ref={listRef}
              removeClippedSubviews={false}
              renderItem={renderItem}
              scrollEventThrottle={16 /* Slower ones may skip the last event, so the end is never seen. */}
              showsVerticalScrollIndicator={false}
              windowSize={9}
            />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{found ? "No messages found" : "No messages yet"}</Text>
              <Text style={styles.emptyBody}>{found ? "Try another word." : `Say hello to ${title}.`}</Text>
            </View>
          )}
          {away && rows.length ? (
            <Pressable accessibilityLabel={newBelow ? `${newBelow} new message${newBelow > 1 ? "s" : ""}. Go to the newest` : "Go to the newest message"} accessibilityRole="button" hitSlop={6} onPress={jumpToNewest} style={({ pressed }) => [styles.jump, pressed && styles.pressed]}>
              <Feather color={c.ink} name="arrow-down" size={20} />
              {newBelow ? <View style={styles.jumpCount}><Text style={styles.jumpCountText}>{Math.min(99, newBelow)}</Text></View> : null}
            </Pressable>
          ) : null}
          {notice ? <View pointerEvents="none" style={styles.noticeRow}><Text style={styles.notice}>{notice}</Text></View> : null}
        </View>

        {searching ? null : checkedIn ? (
          <Composer
            accountId={accountId}
            attaching={attaching}
            files={files}
            onAttach={() => void attach()}
            onCancelReply={() => setReplyingTo(null)}
            onHint={setNotice}
            onRemoveFile={(uri) => setFiles((current) => current.filter((file) => file.uri !== uri))}
            onSend={send}
            onSendVoice={sendVoice}
            onText={(next) => { setText(next); if (next) room.noteTyping(); }}
            replyingTo={replyingTo}
            text={text}
            voice={voice}
          />
        ) : (
          <Pressable accessibilityLabel="Check in to enable messaging" accessibilityRole="button" onPress={() => navigation.navigate("Home")} style={({ pressed }) => [styles.locked, pressed && styles.pressed]}>
            <Feather color={c.ink} name="lock" size={18} />
            <Text style={styles.lockedText}>Check in to send messages</Text>
            <Feather color={c.muted} name="chevron-right" size={19} />
          </Pressable>
        )}
      </KeyboardAvoidingView>

      <MessageMenu
        items={menu}
        accountId={accountId}
        note={chosen ? menuNote(chosen) : ""}
        onClose={() => setSelected(null)}
        onReact={chosen && canReact && checkedIn && chosen.kind !== "CALL" && !chosen.id.startsWith("pending:") ? (emoji) => { setSelected(null); void react(chosen, emoji); } : null}
        reaction={chosen?.reactions?.[accountId] ?? null}
        target={selected ? { ...selected, parent: selected.message.replyToMessageId ? byId.get(selected.message.replyToMessageId) ?? null : null } : null}
      />
      <ForwardSheet accountId={accountId} message={forwarding} onClose={() => setForwarding(null)} onProblem={setNotice} />
      <MediaViewer attachment={viewing} onClose={() => setViewing(null)} />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  shell: { flex: 1 },
  header: { alignItems: "center", borderBottomColor: c.line, borderBottomWidth: 1, flexDirection: "row", gap: 9, minHeight: 60, paddingHorizontal: 10 },
  headerButton: { alignItems: "center", height: 44, justifyContent: "center", width: 40 },
  headerCopy: { flex: 1, paddingLeft: 3 },
  headerTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 16, lineHeight: 21 },
  headerStatus: { color: c.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  searchInput: { color: c.text, flex: 1, fontFamily: fonts.regular, fontSize: 16, minHeight: 48 },
  center: { flex: 1 },
  list: { paddingBottom: 12, paddingHorizontal: 14, paddingTop: 10 },
  empty: { alignItems: "center", flex: 1, gap: 4, justifyContent: "center", padding: 30 },
  emptyTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 17 },
  emptyBody: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, textAlign: "center" },
  jump: { alignItems: "center", backgroundColor: c.raised, borderColor: c.line, borderRadius: 22, borderWidth: 1, bottom: 12, elevation: 3, height: 44, justifyContent: "center", position: "absolute", right: 14, width: 44 },
  jumpCount: { alignItems: "center", backgroundColor: c.fill, borderRadius: 10, height: 20, justifyContent: "center", minWidth: 20, paddingHorizontal: 5, position: "absolute", right: -4, top: -8 },
  jumpCountText: { color: c.onFill, fontFamily: fonts.semibold, fontSize: 11 },
  pressed: { opacity: 0.7 },
  noticeRow: { alignItems: "center", left: 20, position: "absolute", right: 20, top: 12 },
  notice: { backgroundColor: c.text, borderRadius: 16, color: c.bg, fontFamily: fonts.medium, fontSize: 13.5, lineHeight: 19, overflow: "hidden", paddingHorizontal: 16, paddingVertical: 10, textAlign: "center" },
  locked: { alignItems: "center", backgroundColor: c.surface, borderRadius: 25, flexDirection: "row", gap: 11, height: 50, marginBottom: 10, marginHorizontal: 12, marginTop: 6, paddingHorizontal: 18 },
  lockedText: { color: c.text, flex: 1, fontFamily: fonts.medium, fontSize: 15 },
}));
