import Feather from "@expo/vector-icons/Feather";
import { memo, useEffect, useRef } from "react";
import { Animated, Image, Linking, PanResponder, Pressable, Text, Vibration, View } from "react-native";
import { AuthenticatedImage } from "../../components/AuthenticatedImage";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";
import { clockTime, type TimelineRow } from "../timeline";
import type { ChatAttachment, ChatMessage } from "../types";
import { Avatar } from "./Avatar";
import { VoiceMessage, VoiceRate } from "./VoiceMessage";

const REPLY_PULL = 52;
/** How far the whole chat moves left to show the time of every message. */
export const TIME_PULL = 70;
const DOUBLE_TAP_MS = 260;
const NEW_MS = 3_000;
const LINK = /(https?:\/\/[^\s]+)/g;
const ONLY_EMOJI = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{FE0F}\u{200D}]|\s){1,14}$/u;

const CALL_TITLE = { COMPLETED: "Audio call", MISSED: "Missed audio call", DECLINED: "Call declined", CANCELLED: "Call cancelled" } as const;
const callLength = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} sec` : `${seconds} sec`;
const firstName = (message: ChatMessage) => message.sender?.name.split(/\s+/)[0] || "Colleague";

export type Place = { x: number; y: number; width: number; height: number };
export type BubbleActions = {
  /** A long press; the place is where the message stands on the screen. */
  open: (message: ChatMessage, place: Place) => void;
  reply: (message: ChatMessage) => void;
  retry: (message: ChatMessage) => void;
  callBack: () => void;
  view: (attachment: ChatAttachment) => void;
  share: (message: ChatMessage) => void;
  jump: (messageId: string) => void;
  /** Double tap; null while the server cannot store reactions. */
  like: ((message: ChatMessage) => void) | null;
};

type Props = {
  row: TimelineRow;
  accountId: string;
  group: boolean;
  parent: ChatMessage | null;
  actions: BubbleActions;
  /** Shared by all rows: 0, or up to -TIME_PULL while the times are shown. */
  reveal: Animated.Value;
  /** The newest message says whether it was seen. */
  newest: boolean;
  /** Marked for a moment after a tap on a reply to it. */
  marked: boolean;
};

export const attachmentLabel = (message: Pick<ChatMessage, "text" | "attachments">) => {
  if (message.text) return message.text;
  const type = message.attachments?.[0]?.mimeType ?? "";
  return type.startsWith("audio/") ? "Voice message" : type.startsWith("video/") ? "Video" : type.startsWith("image/") ? "Photo" : "Attachment";
};

const pathOf = (attachment: ChatAttachment) => `/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`;
const isMedia = (attachment: ChatAttachment) => /^(image|video)\//.test(attachment.mimeType);

function MediaTile({ attachment }: { attachment: ChatAttachment }) {
  const styles = useStyles();
  if (attachment.mimeType.startsWith("video/")) {
    return <View style={[styles.media, styles.video]}><View style={styles.videoPlay}><Feather color="#FFFFFF" name="play" size={24} style={styles.playIcon} /></View>{attachment.sizeBytes ? <Text style={styles.videoSize}>{(attachment.sizeBytes / 1_048_576).toFixed(1)} MB</Text> : null}</View>;
  }
  return (
    <View style={styles.media}>
      {attachment.localUri
        ? <Image resizeMode="cover" source={{ uri: attachment.localUri }} style={styles.photo} />
        : <AuthenticatedImage cacheKey={attachment.id} path={pathOf(attachment)} resizeMode="cover" style={styles.photo} />}
    </View>
  );
}

type QuoteProps = { parent: ChatMessage | null; accountId: string; mine: boolean; onPress?: () => void; onLongPress?: () => void };

/** The message this one answers, inside its own bubble. */
function Quote({ parent, accountId, mine, onPress, onLongPress }: QuoteProps) {
  const styles = useStyles();
  const photo = parent?.attachments?.find((attachment) => attachment.mimeType.startsWith("image/"));
  return (
    <Pressable accessibilityHint="Goes to that message" accessibilityRole="button" delayLongPress={260} onLongPress={onLongPress} onPress={onPress} style={[styles.quote, mine && styles.quoteMine]}>
      {photo && !photo.localUri ? <AuthenticatedImage cacheKey={photo.id} path={pathOf(photo)} resizeMode="cover" style={styles.quotePhoto} /> : null}
      <View style={styles.quoteCopy}>
        <Text numberOfLines={1} style={[styles.quoteName, mine && styles.inkMine]}>{parent ? parent.senderId === accountId ? "You" : firstName(parent) : "Reply"}</Text>
        <Text numberOfLines={2} style={[styles.quoteText, mine && styles.quoteTextMine]}>{parent ? attachmentLabel(parent) : "Earlier message"}</Text>
      </View>
    </Pressable>
  );
}

/** What was said, without its place in the list; the long-press view draws it a second time. */
export function BubbleBody({ item, mine, accountId, parent, first = true, last = true, onQuote, onLongPress }: { item: ChatMessage; mine: boolean; accountId: string; parent: ChatMessage | null; first?: boolean; last?: boolean; onQuote?: () => void; onLongPress?: () => void }) {
  const c = useTheme();
  const styles = useStyles();
  const media = item.attachments?.filter(isMedia) ?? [];
  const others = item.attachments?.filter((attachment) => !isMedia(attachment)) ?? [];
  const call = item.kind === "CALL" && item.call ? item.call : null;
  const missed = call && !mine && call.status === "MISSED";
  // Bubbles of one run lean on each other: the corners between them are small.
  const shape = mine
    ? { borderTopRightRadius: first ? RADIUS : TIGHT, borderBottomRightRadius: last ? RADIUS : TIGHT }
    : { borderTopLeftRadius: first ? RADIUS : TIGHT, borderBottomLeftRadius: last ? RADIUS : TIGHT };
  const bubble = [styles.bubble, mine ? styles.mine : styles.other, shape];
  const ink = mine ? styles.inkMine : null;
  const quote = item.replyToMessageId ? <Quote accountId={accountId} mine={mine} onLongPress={onLongPress} onPress={onQuote} parent={parent} /> : null;
  const plainText = Boolean(item.text) && !ONLY_EMOJI.test(item.text);
  // A photo or an emoji has no bubble of its own to hold the quote.
  const inside = others.length ? "file" : !call && plainText ? "text" : null;
  return (
    <View style={mine ? styles.bodyMine : styles.bodyOther}>
      {quote && !inside ? <View style={[bubble, styles.quoteAlone]}>{quote}</View> : null}
      {media.map((attachment) => <MediaTile attachment={attachment} key={attachment.id} />)}
      {others.map((attachment, index) => {
        const audio = attachment.mimeType.startsWith("audio/");
        const above = index === 0 && inside === "file" ? quote : null;
        return (
          <View key={attachment.id} style={[bubble, audio && styles.voice]}>
            {above ? <View style={audio && styles.voiceQuote}>{above}</View> : null}
            {audio ? <VoiceMessage attachment={attachment} mine={mine} />
              : <View style={styles.file}><Feather color={mine ? c.onFill : c.ink} name="file-text" size={18} /><Text numberOfLines={2} style={[styles.fileName, ink]}>{attachment.filename}</Text></View>}
          </View>
        );
      })}
      {call ? (
        <View style={[bubble, styles.call]}>
          <View style={[styles.callIcon, mine && styles.callIconMine]}><Feather color={missed ? c.danger : mine ? c.onFill : c.ink} name={call.status === "MISSED" ? "phone-missed" : call.status === "COMPLETED" ? mine ? "phone-outgoing" : "phone-incoming" : "phone-off"} size={18} /></View>
          <View>
            <Text style={[styles.callTitle, ink]}>{mine && call.status === "MISSED" ? "No answer" : CALL_TITLE[call.status]}</Text>
            <Text style={[styles.callNote, mine && styles.callNoteMine]}>{call.status === "COMPLETED" ? callLength(call.durationSeconds) : missed ? "Tap to call back" : clockTime(item.createdAt)}</Text>
          </View>
        </View>
      ) : item.text ? !plainText ? <Text style={styles.emoji}>{item.text.trim()}</Text> : (
        <View style={bubble}>
          {inside === "text" ? quote : null}
          <Text style={[styles.text, ink]}>
            {item.text.split(LINK).map((part, index) => index % 2 ? <Text key={index} onPress={() => void Linking.openURL(part).catch(() => undefined)} style={styles.link}>{part}</Text> : part)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Reactions({ reactions, mine, onPress }: { reactions: Record<string, string>; mine: boolean; onPress: () => void }) {
  const styles = useStyles();
  const all = Object.values(reactions);
  const grow = useRef(new Animated.Value(0.3)).current;
  const key = all.join("");
  useEffect(() => {
    grow.setValue(0.3);
    Animated.spring(grow, { bounciness: 14, speed: 18, toValue: 1, useNativeDriver: true }).start();
  }, [grow, key]);
  return (
    <Animated.View style={[styles.reactions, mine ? styles.reactionsMine : styles.reactionsOther, { transform: [{ scale: grow }] }]}>
      <Pressable accessibilityLabel={`${all.length} reaction${all.length > 1 ? "s" : ""}: ${all.join(" ")}`} accessibilityRole="button" hitSlop={8} onPress={onPress} style={styles.reactionsPill}>
        <Text allowFontScaling={false} style={styles.reactionText}>{[...new Set(all)].slice(0, 3).join("")}</Text>
        {all.length > 1 ? <Text allowFontScaling={false} style={styles.reactionCount}>{all.length}</Text> : null}
      </Pressable>
    </Animated.View>
  );
}

function statusText(item: ChatMessage, group: boolean): string {
  const state = item.delivery?.state ?? "DELIVERED";
  if (state === "PENDING") return "Sending…";
  if (state !== "READ") return "Sent";
  return group ? `Seen by ${item.delivery?.readByCount || 1}` : "Seen";
}

function MessageBubbleView({ row, accountId, group, parent, actions, reveal, newest, marked }: Props) {
  const c = useTheme();
  const styles = useStyles();
  const item = row.message;
  const mine = item.senderId === accountId;
  const pending = item.id.startsWith("pending:");
  const failed = item.delivery?.state === "FAILED";
  const media = item.attachments?.find(isMedia);
  const audio = item.attachments?.find((attachment) => attachment.mimeType.startsWith("audio/"));
  const missed = item.kind === "CALL" && !mine && item.call?.status === "MISSED";
  const reactions = item.reactions && Object.keys(item.reactions).length ? item.reactions : null;

  const pull = useRef(new Animated.Value(0)).current;
  const press = useRef(new Animated.Value(1)).current;
  const arrive = useRef(new Animated.Value(Date.now() - new Date(item.createdAt).getTime() < NEW_MS ? 0 : 1)).current;
  useEffect(() => { Animated.spring(arrive, { bounciness: 5, speed: 16, toValue: 1, useNativeDriver: true }).start(); }, [arrive]);

  const latest = useRef({ item, actions });
  latest.current = { item, actions };
  const drag = useRef<{ side: "reply" | "times"; ready: boolean }>({ side: "reply", ready: false }).current;
  const swipe = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_event, move) => {
      if (Math.abs(move.dx) < 14 || Math.abs(move.dx) < Math.abs(move.dy) * 2.2) return false;
      const { item: current } = latest.current;
      if (move.dx > 0 && (current.kind === "CALL" || current.id.startsWith("pending:"))) return false;
      drag.side = move.dx > 0 ? "reply" : "times";
      drag.ready = false;
      return true;
    },
    onPanResponderMove: (_event, move) => {
      if (drag.side === "times") { reveal.setValue(Math.min(0, Math.max(-TIME_PULL, move.dx * 0.8))); return; }
      const distance = Math.max(0, Math.min(REPLY_PULL + 16, move.dx * 0.6));
      pull.setValue(distance);
      if (!drag.ready && distance >= REPLY_PULL) { drag.ready = true; Vibration.vibrate(12); }
      else if (distance < REPLY_PULL) drag.ready = false;
    },
    onPanResponderRelease: () => {
      if (drag.side === "reply" && drag.ready) latest.current.actions.reply(latest.current.item);
      Animated.spring(drag.side === "reply" ? pull : reveal, { bounciness: 4, speed: 20, toValue: 0, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => {
      Animated.spring(pull, { toValue: 0, useNativeDriver: true }).start();
      Animated.spring(reveal, { toValue: 0, useNativeDriver: true }).start();
    },
  })).current;

  const body = useRef<View>(null);
  const open = () => {
    Vibration.vibrate(12);
    body.current?.measureInWindow((x, y, width, height) => actions.open(item, { x, y, width, height }));
  };
  const tapped = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (tapped.current) clearTimeout(tapped.current); }, []);
  const single = failed ? () => actions.retry(item) : media ? () => actions.view(media) : missed ? actions.callBack : null;
  const like = pending || item.kind === "CALL" ? null : actions.like;
  const tap = () => {
    if (!like) { single?.(); return; }
    if (tapped.current) {
      clearTimeout(tapped.current);
      tapped.current = null;
      Vibration.vibrate(12);
      like(item);
      return;
    }
    tapped.current = setTimeout(() => { tapped.current = null; single?.(); }, DOUBLE_TAP_MS);
  };

  return (
    <View style={row.first ? styles.runStart : styles.runNext}>
      {row.stamp ? <Text style={styles.stamp}>{row.stamp}</Text> : null}
      <View {...swipe.panHandlers} style={marked && styles.marked}>
        <Animated.View pointerEvents="none" style={[styles.replyMark, { opacity: pull.interpolate({ inputRange: [0, REPLY_PULL], outputRange: [0, 1] }), transform: [{ scale: pull.interpolate({ extrapolate: "clamp", inputRange: [0, REPLY_PULL], outputRange: [0.5, 1] }) }] }]}><Feather color={c.ink} name="corner-up-left" size={16} /></Animated.View>
        <Animated.View style={{ opacity: arrive, transform: [{ translateX: Animated.add(pull, reveal) }, { translateY: arrive.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }}>
          {!mine && group && row.first ? <Text numberOfLines={1} style={[styles.above, styles.sender]}>{item.sender?.name || "Colleague"}</Text> : null}
          {item.forwardedFromMessageId ? <View style={[styles.forwarded, mine ? styles.forwardedMine : styles.forwardedOther]}><Feather color={c.muted} name="corner-up-right" size={12} /><Text style={styles.above}>{mine ? "You forwarded a message" : "Forwarded a message"}</Text></View> : null}
          <View style={[styles.line, mine && styles.lineMine]}>
            {mine ? null : <View style={styles.face}>{row.last ? <Avatar name={item.sender?.name || "Colleague"} photoKey={item.sender?.photoKey} size={28} /> : null}</View>}
            <Animated.View ref={body} style={[styles.hold, pending && !failed && styles.pending, { transform: [{ scale: press }] }]}>
              <Pressable
                accessibilityHint={single ? undefined : "Hold for reply, forward and copy"}
                delayLongPress={260}
                onLongPress={open}
                onPress={tap}
                onPressIn={() => Animated.spring(press, { speed: 40, toValue: 0.965, useNativeDriver: true }).start()}
                onPressOut={() => Animated.spring(press, { speed: 30, toValue: 1, useNativeDriver: true }).start()}
              >
                <BubbleBody accountId={accountId} first={row.first} item={item} last={row.last} mine={mine} onLongPress={open} onQuote={() => actions.jump(item.replyToMessageId ?? "")} parent={parent} />
              </Pressable>
            </Animated.View>
            {media && !pending ? <Pressable accessibilityLabel="Forward" accessibilityRole="button" hitSlop={8} onPress={() => actions.share(item)} style={({ pressed }) => [styles.share, pressed && styles.pressed]}><Feather color={c.ink} name="send" size={15} /></Pressable> : null}
            {audio ? <View style={styles.rate}><VoiceRate attachmentId={audio.id} /></View> : null}
          </View>
          {reactions ? <Reactions mine={mine} onPress={open} reactions={reactions} /> : null}
          {failed ? <Pressable accessibilityRole="button" hitSlop={8} onPress={() => actions.retry(item)}><Text style={[styles.status, styles.failed]}>Not sent. Tap to try again.</Text></Pressable>
            : newest && mine && item.kind !== "CALL" ? <Text style={styles.status}>{statusText(item, group)}</Text> : null}
          <View pointerEvents="none" style={styles.time}><Text allowFontScaling={false} style={styles.timeText}>{clockTime(item.createdAt)}</Text></View>
        </Animated.View>
      </View>
    </View>
  );
}

export const MessageBubble = memo(MessageBubbleView, (before, after) => before.row.message === after.row.message
  && before.row.stamp === after.row.stamp && before.row.first === after.row.first && before.row.last === after.row.last
  && before.parent === after.parent && before.actions === after.actions && before.group === after.group && before.accountId === after.accountId
  && before.newest === after.newest && before.marked === after.marked && before.reveal === after.reveal);

const RADIUS = 20;
const TIGHT = 6;
const FACE = 36;
const useStyles = makeStyles((c) => ({
  runStart: { marginTop: 11 },
  runNext: { marginTop: 3 },
  stamp: { alignSelf: "center", color: c.muted, fontFamily: fonts.regular, fontSize: 12.5, marginBottom: 12, marginTop: 14 },
  marked: { backgroundColor: c.tint, borderRadius: 20 },
  replyMark: { alignItems: "center", alignSelf: "flex-start", backgroundColor: c.tint, borderRadius: 16, height: 32, justifyContent: "center", left: 4, marginTop: -16, position: "absolute", top: "50%", width: 32 },
  above: { color: c.muted, fontFamily: fonts.medium, fontSize: 12.5 },
  sender: { marginBottom: 4, marginLeft: FACE + 12 },
  forwarded: { alignItems: "center", flexDirection: "row", gap: 5, marginBottom: 4 },
  forwardedMine: { justifyContent: "flex-end", marginRight: 6 },
  forwardedOther: { marginLeft: FACE + 12 },
  quote: { borderLeftColor: c.ink, borderLeftWidth: 3, flexDirection: "row", gap: 9, marginBottom: 6, marginTop: 2, paddingLeft: 9, paddingVertical: 1 },
  quoteMine: { borderLeftColor: c.onFill },
  quoteAlone: { marginBottom: 1 },
  quoteCopy: { flexShrink: 1 },
  quoteName: { color: c.text, fontFamily: fonts.semibold, fontSize: 13.5, lineHeight: 19 },
  quoteText: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 19 },
  quoteTextMine: { color: c.onFillMuted },
  quotePhoto: { borderRadius: 8, height: 38, width: 38 },
  line: { alignItems: "flex-end", flexDirection: "row" },
  lineMine: { flexDirection: "row-reverse" },
  face: { width: FACE },
  hold: { maxWidth: "80%" },
  pending: { opacity: 0.6 },
  pressed: { opacity: 0.6 },
  share: { alignItems: "center", alignSelf: "center", backgroundColor: c.surface, borderRadius: 17, height: 34, justifyContent: "center", marginHorizontal: 10, width: 34 },
  rate: { alignSelf: "center", marginHorizontal: 8 },
  bodyMine: { alignItems: "flex-end", gap: 3 },
  bodyOther: { alignItems: "flex-start", gap: 3 },
  bubble: { borderRadius: RADIUS, paddingHorizontal: 14, paddingVertical: 9 },
  mine: { backgroundColor: c.fill },
  other: { backgroundColor: c.surface },
  inkMine: { color: c.onFill },
  text: { color: c.text, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  link: { textDecorationLine: "underline" },
  emoji: { fontSize: 42, lineHeight: 54 },
  voice: { paddingLeft: 8, paddingVertical: 8 },
  voiceQuote: { paddingLeft: 6 },
  file: { alignItems: "center", flexDirection: "row", gap: 10 },
  fileName: { color: c.text, flexShrink: 1, fontFamily: fonts.medium, fontSize: 14 },
  call: { alignItems: "center", flexDirection: "row", gap: 12, paddingLeft: 10, paddingRight: 20 },
  callIcon: { alignItems: "center", backgroundColor: c.tint, borderRadius: 20, height: 40, justifyContent: "center", width: 40 },
  callIconMine: { backgroundColor: c.onFillSoft },
  callTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 14.5, lineHeight: 21 },
  callNote: { color: c.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  callNoteMine: { color: c.onFillMuted },
  media: { backgroundColor: c.surface, borderRadius: RADIUS, height: 290, overflow: "hidden", width: 232 },
  photo: { height: 290, width: 232 },
  video: { alignItems: "center", justifyContent: "center" },
  videoPlay: { alignItems: "center", backgroundColor: c.fill, borderRadius: 30, height: 60, justifyContent: "center", width: 60 },
  videoSize: { bottom: 12, color: c.muted, fontFamily: fonts.medium, fontSize: 12.5, position: "absolute" },
  playIcon: { marginLeft: 4 },
  reactions: { marginTop: -9 },
  reactionsMine: { alignSelf: "flex-end", marginRight: 12 },
  reactionsOther: { alignSelf: "flex-start", marginLeft: FACE + 12 },
  reactionsPill: { alignItems: "center", backgroundColor: c.bg, borderColor: c.line, borderRadius: 13, borderWidth: 1, flexDirection: "row", gap: 4, height: 26, paddingHorizontal: 7 },
  reactionText: { fontSize: 13.5, lineHeight: 19 },
  reactionCount: { color: c.muted, fontFamily: fonts.semibold, fontSize: 12 },
  status: { alignSelf: "flex-end", color: c.muted, fontFamily: fonts.regular, fontSize: 12.5, marginRight: 6, marginTop: 5 },
  failed: { color: c.danger, fontFamily: fonts.medium },
  time: { bottom: 0, justifyContent: "center", position: "absolute", right: -TIME_PULL - 4, top: 0, width: TIME_PULL },
  timeText: { color: c.muted, fontFamily: fonts.medium, fontSize: 11.5, textAlign: "center" },
}));
