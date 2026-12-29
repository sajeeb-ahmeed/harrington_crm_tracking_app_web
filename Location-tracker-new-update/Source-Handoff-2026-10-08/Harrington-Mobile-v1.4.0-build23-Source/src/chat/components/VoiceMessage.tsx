import { useEffect, useMemo } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { loadProtectedFile } from "../../components/AuthenticatedImage";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";
import { voiceCacheName } from "../outbox";
import type { ChatAttachment } from "../types";
import { clock, readVoiceNote, VOICE_BARS } from "../voiceNote";
import { nextVoiceRate, seekVoice, toggleVoice, useVoicePlayer, type VoiceSource } from "../voicePlayer";
import { PlayMark } from "./PlayMark";
import { Waveform } from "./Waveform";

// Voice messages from older app versions carry no shape: an even row of dots.
const NO_SHAPE = Array.from({ length: VOICE_BARS }, () => 1);

export function voiceSource(attachment: ChatAttachment): VoiceSource {
  return {
    id: attachment.id,
    seconds: readVoiceNote(attachment.filename)?.seconds ?? 0,
    load: () => attachment.localUri
      ? Promise.resolve(attachment.localUri)
      : loadProtectedFile(`/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`, voiceCacheName(attachment.id)),
  };
}

export function VoiceMessage({ attachment, mine }: { attachment: ChatAttachment; mine: boolean }) {
  const c = useTheme();
  const styles = useStyles();
  const note = useMemo(() => readVoiceNote(attachment.filename), [attachment.filename]);
  const source = useMemo(() => voiceSource(attachment), [attachment]);
  // Only the message being played follows the player; the others do not redraw.
  const state = useVoicePlayer((player) => player.id === attachment.id ? player : null);
  // Fetched when it comes on screen, so it starts at once when tapped.
  useEffect(() => { void source.load().catch(() => undefined); }, [source]);

  const color = mine ? c.onFill : c.ink;
  const mark = mine ? c.fill : c.onFill;
  const playing = state?.status === "playing";
  const failed = state?.status === "failed";
  const duration = state?.duration || note?.seconds || 0;
  // Counts down while it plays, so it always says how much is left to hear.
  const label = failed ? "Retry" : duration ? clock(Math.max(0, duration - (state?.position ?? 0))) : "";
  return (
    <View style={styles.row}>
      <Pressable accessibilityLabel={failed ? "Could not play. Try again" : playing ? "Pause voice message" : "Play voice message"} accessibilityRole="button" hitSlop={8} onPress={() => void toggleVoice(source)} style={({ pressed }) => [styles.play, mine && styles.playMine, pressed && styles.pressed]}>
        {state?.status === "loading" ? <ActivityIndicator color={mark} size="small" /> : <PlayMark color={mark} playing={playing} size={15} />}
      </Pressable>
      <Waveform
        bars={note?.bars ?? NO_SHAPE}
        color={color}
        onSeek={state ? (fraction) => seekVoice(attachment.id, fraction) : undefined}
        playing={playing}
        progress={state && duration ? Math.min(1, state.position / duration) : 0}
        track={mine ? c.onFillFaint : `${c.ink}57`}
      />
      <Text numberOfLines={1} style={[styles.time, mine && styles.timeMine, failed && !mine && styles.failed]}>{label}</Text>
    </View>
  );
}

/** Beside the bubble while its voice message is in use: 1×, 1.5×, 2×. */
export function VoiceRate({ attachmentId }: { attachmentId: string }) {
  const styles = useStyles();
  const rate = useVoicePlayer((player) => player.id === attachmentId && player.status !== "failed" ? player.rate : null);
  if (rate === null) return null;
  return <Pressable accessibilityLabel={`Playback speed ${rate}`} accessibilityRole="button" hitSlop={8} onPress={nextVoiceRate} style={({ pressed }) => [styles.rate, pressed && styles.pressed]}><Text allowFontScaling={false} style={styles.rateText}>{rate}×</Text></Pressable>;
}

const useStyles = makeStyles((c) => ({
  row: { alignItems: "center", flexDirection: "row", gap: 10, height: 36 },
  play: { alignItems: "center", backgroundColor: c.fill, borderRadius: 18, height: 36, justifyContent: "center", width: 36 },
  playMine: { backgroundColor: c.onFill },
  pressed: { opacity: 0.6 },
  time: { color: c.text, fontFamily: fonts.regular, fontSize: 13, fontVariant: ["tabular-nums"], minWidth: 30, textAlign: "right" },
  timeMine: { color: c.onFill },
  failed: { color: c.danger },
  rate: { alignItems: "center", backgroundColor: c.tint, borderRadius: 9, height: 28, justifyContent: "center", minWidth: 38, paddingHorizontal: 8 },
  rateText: { color: c.ink, fontFamily: fonts.semibold, fontSize: 12.5 },
}));
