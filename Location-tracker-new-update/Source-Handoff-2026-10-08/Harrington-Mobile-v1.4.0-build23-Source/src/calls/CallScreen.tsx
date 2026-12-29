import Feather from "@expo/vector-icons/Feather";
import { useEffect, useRef } from "react";
import { Animated, Easing, Modal, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Avatar } from "../chat/components/Avatar";
import { Dial } from "../components/Dial";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";
import type { CallContextValue } from "./types";

type Person = { name: string; photoKey?: string | null };

const ALL_ROUND = "1".repeat(96);
const formatClock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

/** The day's dial around the picture: in colour and breathing until someone is on the line. */
function Picture({ person, group, waiting }: { person: Person; group: boolean; waiting: boolean }) {
  const wave = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!waiting) { wave.setValue(0); return; }
    const half = (toValue: number) => Animated.timing(wave, { duration: 900, easing: Easing.inOut(Easing.quad), toValue, useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
    loop.start();
    return () => loop.stop();
  }, [waiting, wave]);
  const styles = useStyles();
  return (
    <View style={styles.pictureBox}>
      <Animated.View style={[styles.ring, { opacity: wave.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }), transform: [{ scale: wave.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] }) }] }]}>
        <Dial size={RING} worked={waiting ? ALL_ROUND : ""} />
      </Animated.View>
      <Avatar group={group} name={person.name} photoKey={group ? null : person.photoKey} size={132} />
    </View>
  );
}

function CallButton({ icon, label, onPress, tone = "plain" }: { icon: keyof typeof Feather.glyphMap; label: string; onPress: () => void; tone?: "plain" | "active" | "end" | "answer" }) {
  const c = useTheme();
  const styles = useStyles();
  return (
    <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ selected: tone === "active" }} hitSlop={8} onPress={onPress} style={({ pressed }) => [styles.buttonBox, pressed && styles.pressed]}>
      <View style={[styles.button, styles[tone]]}><Feather color={tone === "active" ? c.ink : tone === "plain" ? c.text : c.onFill} name={icon} size={26} /></View>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

/** Shown when a call is opened from its alert, until the call itself is there. */
export function OpeningCallScreen({ name, message, finished, onClose }: { name: string; message: string; finished: boolean; onClose: () => void }) {
  const styles = useStyles();
  return (
    <Modal animationType="fade" navigationBarTranslucent onRequestClose={onClose} statusBarTranslucent transparent={false} visible>
      <SafeAreaView style={styles.screen}>
        <View style={styles.identity}>
          <Picture group={false} person={{ name }} waiting={!finished} />
          <Text numberOfLines={2} style={styles.name}>{name}</Text>
          <Text style={styles.status}>{message}</Text>
        </View>
        <View style={styles.controls}><CallButton icon="x" label="Close" onPress={onClose} tone="end" /></View>
      </SafeAreaView>
    </Modal>
  );
}

export function CallScreen({ value, accountId, remoteRinging }: { value: CallContextValue; accountId: string; remoteRinging: boolean }) {
  const { call, phase, muted, speaker, durationSeconds, error } = value;
  const styles = useStyles();
  if (!call || phase === "idle") return null;
  const group = call.conversationType === "GROUP";
  const creator = call.profiles.find((profile) => profile.id === call.createdBy);
  const other = call.profiles.find((profile) => profile.id !== accountId) ?? creator;
  const title = group ? call.conversationName || "Group call" : other?.name || "Audio call";
  const joined = call.participants.filter((participant) => participant.status === "JOINED").length;
  const status = phase === "incoming" ? group ? `${creator?.name || "A colleague"} is calling` : "Harrington audio call"
    : phase === "ringing" ? remoteRinging ? "Ringing…" : "Calling…"
      : phase === "connecting" ? "Connecting…"
        : phase === "active" ? formatClock(durationSeconds)
          : error || "Call ended";
  return (
    <Modal animationType="fade" navigationBarTranslucent statusBarTranslucent transparent={false} visible>
      <SafeAreaView style={styles.screen}>
        <View style={styles.identity}>
          <Picture group={group} person={other ?? { name: title }} waiting={phase === "incoming" || phase === "ringing" || phase === "connecting"} />
          <Text numberOfLines={2} style={styles.name}>{title}</Text>
          <Text accessibilityLiveRegion={phase === "active" ? "none" : "polite"} style={[styles.status, phase === "active" && styles.clock]}>{status}</Text>
          {group && phase !== "incoming" ? <Text style={styles.count}>{joined} of {call.participants.length} on the call</Text> : null}
          {error && (phase === "incoming" || phase === "connecting") ? <Text style={styles.notice}>{error}</Text> : null}
        </View>
        {phase === "incoming" ? (
          <View style={[styles.controls, styles.answerControls]}>
            <CallButton icon="phone-off" label="Decline" onPress={() => void value.declineCall()} tone="end" />
            <CallButton icon="phone" label="Answer" onPress={() => void value.acceptCall()} tone="answer" />
          </View>
        ) : phase === "error" ? (
          <View style={styles.controls}><CallButton icon="x" label="Close" onPress={() => void value.leaveCall()} tone="end" /></View>
        ) : phase === "ended" ? <View style={styles.controls} /> : (
          <View style={styles.controls}>
            <CallButton icon={muted ? "mic-off" : "mic"} label={muted ? "Unmute" : "Mute"} onPress={value.toggleMute} tone={muted ? "active" : "plain"} />
            <CallButton icon="volume-2" label="Speaker" onPress={value.toggleSpeaker} tone={speaker ? "active" : "plain"} />
            <CallButton icon="phone-off" label="End" onPress={() => void value.leaveCall()} tone="end" />
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const RING = 216;
const useStyles = makeStyles((c) => ({
  screen: { backgroundColor: c.bg, flex: 1, paddingHorizontal: 20 },
  identity: { alignItems: "center", flex: 1, justifyContent: "center", paddingBottom: 20 },
  pictureBox: { alignItems: "center", height: RING, justifyContent: "center", marginBottom: 34, width: RING },
  ring: { left: 0, position: "absolute", top: 0 },
  name: { color: c.text, fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4, textAlign: "center" },
  status: { color: c.muted, fontFamily: fonts.regular, fontSize: 16, lineHeight: 23, marginTop: 4, textAlign: "center" },
  clock: { fontSize: 18, fontVariant: ["tabular-nums"] },
  count: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, marginTop: 6 },
  notice: { color: c.text, fontFamily: fonts.regular, fontSize: 14.5, lineHeight: 21, marginTop: 14, maxWidth: 310, textAlign: "center" },
  controls: { flexDirection: "row", gap: 18, justifyContent: "center", marginBottom: 48, minHeight: 100 },
  answerControls: { gap: 74 },
  buttonBox: { alignItems: "center", gap: 9, minWidth: 86 },
  button: { alignItems: "center", borderRadius: 34, height: 68, justifyContent: "center", width: 68 },
  buttonText: { color: c.text, fontFamily: fonts.medium, fontSize: 14 },
  plain: { backgroundColor: c.surface },
  active: { backgroundColor: c.tint },
  end: { backgroundColor: c.end },
  answer: { backgroundColor: c.answer },
  pressed: { opacity: 0.7 },
}));
