import Feather from "@expo/vector-icons/Feather";
import { useEffect, useRef, useState } from "react";
import { Animated, Image, Keyboard, PanResponder, Pressable, Text, TextInput, Vibration, View } from "react-native";
import type { NativeUploadFile } from "../../api/uploads";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";
import type { ChatMessage } from "../types";
import type { VoiceDraft, VoiceRecorder } from "../useVoiceRecorder";
import { attachmentLabel } from "./MessageBubble";
import { RecorderRow } from "./RecorderRow";

// A short tap keeps recording with free hands; a longer press records while held.
const TAP_MS = 350;
const CANCEL_PULL = 110;
const LOCK_PULL = 70;

type Props = {
  text: string;
  files: NativeUploadFile[];
  replyingTo: ChatMessage | null;
  accountId: string;
  attaching: boolean;
  voice: VoiceRecorder;
  onText: (text: string) => void;
  onAttach: () => void;
  onRemoveFile: (uri: string) => void;
  onCancelReply: () => void;
  onSend: () => void;
  onSendVoice: (draft: VoiceDraft) => void;
  onHint: (message: string) => void;
};

export function Composer(props: Props) {
  const c = useTheme();
  const styles = useStyles();
  const { text, files, replyingTo, accountId, attaching, voice, onText, onAttach, onRemoveFile, onCancelReply } = props;
  const [holding, setHolding] = useState(false);
  const [pull, setPull] = useState(0);
  const input = useRef<TextInput>(null);
  const recording = voice.phase !== "idle";
  const canSend = recording ? !holding : Boolean(text.trim()) || files.length > 0;
  const grow = useRef(new Animated.Value(1)).current;
  useEffect(() => { Animated.spring(grow, { speed: 30, toValue: holding ? 1.5 : 1, useNativeDriver: true }).start(); }, [grow, holding]);
  // The lock over the button nods upwards: slide there to talk with free hands.
  const nod = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!holding) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(nod, { duration: 550, toValue: 1, useNativeDriver: true }),
      Animated.timing(nod, { duration: 550, toValue: 0, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [holding, nod]);
  useEffect(() => {
    if (!replyingTo) return;
    // Android does not bring a hidden keyboard back to a field that still has the cursor.
    if (!Keyboard.isVisible()) input.current?.blur();
    input.current?.focus();
  }, [replyingTo]);

  const sendVoice = async () => {
    const draft = await voice.finish();
    if (draft) {
      voice.clear();
      props.onSendVoice(draft);
    } else props.onHint("Too short. Tap the mic once and speak, or hold it while you speak.");
  };

  const press = () => {
    if (recording) void sendVoice();
    else if (canSend) props.onSend();
    else void voice.start().then((started) => { if (started) Vibration.vibrate(20); });
  };

  // The button stays mounted while the text field turns into the recording row,
  // so one finger can start, hold, cancel and send.
  const latest = useRef({ press, sendVoice, voice, canSend, recording });
  latest.current = { press, sendVoice, voice, canSend, recording };
  const hold = useRef<{ at: number; starting: Promise<boolean> | null; over: boolean }>({ at: 0, starting: null, over: true }).current;
  const button = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      hold.at = Date.now();
      hold.over = false;
      hold.starting = null;
      if (latest.current.recording || latest.current.canSend) return;
      setPull(0);
      hold.starting = latest.current.voice.start().then((started) => {
        if (started) Vibration.vibrate(20);
        if (started && !hold.over) setHolding(true);
        return started;
      });
    },
    onPanResponderMove: (_event, move) => {
      if (!hold.starting || hold.over || Date.now() - hold.at < TAP_MS) return;
      setPull(Math.min(1, Math.max(0, -move.dx / CANCEL_PULL)));
      if (move.dy < -LOCK_PULL && move.dx > -CANCEL_PULL / 2) {
        // Locked: the finger can leave and the recording goes on.
        hold.over = true;
        setHolding(false);
        Vibration.vibrate(20);
        return;
      }
      if (move.dx > -CANCEL_PULL) return;
      hold.over = true;
      setHolding(false);
      Vibration.vibrate(30);
      void hold.starting.then(() => latest.current.voice.cancel());
    },
    onPanResponderRelease: () => {
      if (hold.over) return;
      hold.over = true;
      setHolding(false);
      if (!hold.starting) { latest.current.press(); return; }
      if (Date.now() - hold.at < TAP_MS) return;
      void hold.starting.then((started) => { if (started) void latest.current.sendVoice(); });
    },
    // Android's permission question takes the finger away: keep recording hands-free.
    onPanResponderTerminate: () => { hold.over = true; setHolding(false); },
  })).current;

  const typed = canSend && !recording;
  return (
    <View style={styles.shell}>
      {replyingTo ? (
        <View style={styles.reply}>
          <View style={styles.replyCopy}>
            <Text numberOfLines={1} style={styles.replyName}>Replying to {replyingTo.senderId === accountId ? "yourself" : replyingTo.sender?.name || "a colleague"}</Text>
            <Text numberOfLines={1} style={styles.replyText}>{attachmentLabel(replyingTo)}</Text>
          </View>
          <Pressable accessibilityLabel="Cancel reply" accessibilityRole="button" hitSlop={12} onPress={onCancelReply}><Feather color={c.muted} name="x" size={20} /></Pressable>
        </View>
      ) : null}
      {holding ? <Text style={[styles.hint, { opacity: Math.max(0.15, 1 - pull), transform: [{ translateX: -pull * 34 }] }]}>Slide left to cancel, up to lock</Text> : null}
      <View style={[styles.field, recording && styles.fieldRecording]}>
        {files.length && !recording ? (
          <View style={styles.files}>
            {files.map((file) => (
              <View key={file.uri} style={styles.file}>
                {file.type.startsWith("video/") ? <Feather color={c.ink} name="video" size={22} /> : <Image source={{ uri: file.uri }} style={styles.thumb} />}
                <Pressable accessibilityLabel="Remove attachment" accessibilityRole="button" hitSlop={8} onPress={() => onRemoveFile(file.uri)} style={styles.remove}><Feather color={c.bg} name="x" size={13} /></Pressable>
              </View>
            ))}
          </View>
        ) : null}
        <View style={styles.row}>
          {recording ? <RecorderRow holding={holding} voice={voice} /> : (
            <>
              <Pressable accessibilityLabel="Attach photo or video" accessibilityRole="button" disabled={attaching} hitSlop={6} onPress={onAttach} style={({ pressed }) => [styles.attach, (pressed || attaching) && styles.dim]}><Feather color={c.onFill} name="image" size={18} /></Pressable>
              <TextInput
                accessibilityLabel="Message"
                maxLength={5000}
                multiline
                onChangeText={onText}
                placeholder="Message"
                placeholderTextColor={c.muted}
                ref={input}
                style={styles.input}
                value={text}
              />
            </>
          )}
          <View>
            {holding ? <Animated.View pointerEvents="none" style={[styles.lock, { transform: [{ translateY: nod.interpolate({ inputRange: [0, 1], outputRange: [0, -7] }) }] }]}><Feather color={c.text} name="lock" size={15} /><Feather color={c.muted} name="chevron-up" size={15} /></Animated.View> : null}
            <Animated.View
              {...button.panHandlers}
              accessibilityActions={[{ name: "activate" }]}
              accessibilityLabel={canSend ? recording ? "Send voice message" : "Send message" : holding ? "Release to send" : "Record voice message"}
              accessibilityRole="button"
              accessible
              hitSlop={8}
              onAccessibilityAction={press}
              style={[styles.round, typed && styles.roundSend, recording && styles.roundRecording, { transform: [{ scale: grow }] }]}
            >
              <Feather color={typed ? c.onFill : recording ? c.fill : c.text} name={canSend ? "arrow-up" : "mic"} size={21} />
            </Animated.View>
          </View>
        </View>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  shell: { backgroundColor: c.bg, paddingBottom: 10, paddingHorizontal: 12, paddingTop: 6 },
  hint: { color: c.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 18, paddingBottom: 8, textAlign: "center" },
  field: { backgroundColor: c.surface, borderRadius: 25, padding: 5 },
  fieldRecording: { backgroundColor: c.fill },
  row: { alignItems: "flex-end", flexDirection: "row" },
  input: { color: c.text, flex: 1, fontFamily: fonts.regular, fontSize: 15.5, lineHeight: 21, maxHeight: 126, minHeight: 40, paddingBottom: 9, paddingHorizontal: 11, paddingTop: 9, textAlignVertical: "center" },
  attach: { alignItems: "center", backgroundColor: c.fill, borderRadius: 19, height: 38, justifyContent: "center", margin: 1, width: 38 },
  dim: { opacity: 0.5 },
  round: { alignItems: "center", borderRadius: 19, height: 38, justifyContent: "center", margin: 1, width: 38 },
  roundSend: { backgroundColor: c.fill },
  roundRecording: { backgroundColor: c.onFill },
  lock: { alignItems: "center", alignSelf: "center", backgroundColor: c.raised, borderColor: c.line, borderRadius: 18, borderWidth: 1, bottom: 66, gap: 4, height: 58, justifyContent: "center", position: "absolute", width: 36 },
  reply: { alignItems: "center", borderTopColor: c.line, borderTopWidth: 1, flexDirection: "row", gap: 12, marginHorizontal: -12, marginTop: -6, paddingBottom: 10, paddingHorizontal: 20, paddingTop: 10 },
  replyCopy: { flex: 1 },
  replyName: { color: c.text, fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  replyText: { color: c.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  files: { flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 8 },
  file: { alignItems: "center", backgroundColor: c.tint, borderRadius: 14, height: 70, justifyContent: "center", width: 70 },
  thumb: { borderRadius: 14, height: 70, width: 70 },
  remove: { alignItems: "center", backgroundColor: c.text, borderRadius: 11, height: 22, justifyContent: "center", position: "absolute", right: -6, top: -6, width: 22 },
}));
