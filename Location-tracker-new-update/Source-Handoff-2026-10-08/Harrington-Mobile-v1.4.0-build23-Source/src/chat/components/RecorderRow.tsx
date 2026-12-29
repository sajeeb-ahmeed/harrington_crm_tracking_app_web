import Feather from "@expo/vector-icons/Feather";
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, Text, View } from "react-native";
import { makeStyles, useTheme } from "../../theme";
import { fonts } from "../../theme/typography";
import type { VoiceDraft, VoiceRecorder } from "../useVoiceRecorder";
import { clock } from "../voiceNote";
import { seekVoice, toggleVoice, useVoicePlayer } from "../voicePlayer";
import { PlayMark } from "./PlayMark";
import { Waveform } from "./Waveform";

const TICK_MS = 90;
const LIVE_BARS = 40;
const DRAFT_ID = "draft";

function Live({ voice, holding }: { voice: VoiceRecorder; holding: boolean }) {
  const styles = useStyles();
  const [now, setNow] = useState<{ seconds: number; levels: number[] }>({ seconds: 0, levels: [] });
  const listen = useRef(voice.listen);
  listen.current = voice.listen;
  const blink = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const timer = setInterval(() => {
      const { seconds, levels } = listen.current();
      setNow({ seconds, levels: levels.slice(-LIVE_BARS) });
    }, TICK_MS);
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(blink, { duration: 600, toValue: 0.25, useNativeDriver: true }),
      Animated.timing(blink, { duration: 600, toValue: 1, useNativeDriver: true }),
    ]));
    loop.start();
    return () => { clearInterval(timer); loop.stop(); };
  }, [blink]);
  return (
    <>
      {holding ? <Animated.View style={[styles.dot, { opacity: blink }]} /> : null}
      <View style={styles.live}>{now.levels.map((level, index) => <View key={index} style={[styles.liveBar, { height: 3 + level * 23 }]} />)}</View>
      <Text accessibilityLiveRegion="none" style={[styles.timer, holding && styles.timerHolding]}>{clock(Math.floor(now.seconds))}</Text>
    </>
  );
}

function Review({ draft }: { draft: VoiceDraft }) {
  const c = useTheme();
  const styles = useStyles();
  const state = useVoicePlayer((player) => player.id === DRAFT_ID ? player : null);
  const playing = state?.status === "playing";
  return (
    <>
      <Pressable accessibilityLabel={playing ? "Pause your recording" : "Listen to your recording"} accessibilityRole="button" hitSlop={8} onPress={() => void toggleVoice({ id: DRAFT_ID, seconds: draft.seconds, load: () => Promise.resolve(draft.uri) })} style={styles.side}><PlayMark color={c.onFill} playing={playing} size={17} /></Pressable>
      <View style={styles.reviewWave}>
        <Waveform bars={draft.bars} color={c.onFill} onSeek={state ? (fraction) => seekVoice(DRAFT_ID, fraction) : undefined} playing={playing} progress={state ? Math.min(1, state.position / (state.duration || draft.seconds)) : 0} track={c.onFillFaint} />
      </View>
      <Text style={styles.timer}>{clock(state ? Math.max(0, draft.seconds - state.position) : draft.seconds)}</Text>
    </>
  );
}

/** Takes the place of the text field while a voice message is recorded or checked. */
export function RecorderRow({ voice, holding }: { voice: VoiceRecorder; holding: boolean }) {
  const c = useTheme();
  const styles = useStyles();
  const review = voice.phase === "review" ? voice.draft : null;
  return (
    <View style={styles.row}>
      {holding ? null : <Pressable accessibilityLabel="Delete recording" accessibilityRole="button" hitSlop={8} onPress={() => void voice.cancel()} style={({ pressed }) => [styles.bin, pressed && styles.pressed]}><Feather color={c.onFill} name="trash-2" size={18} /></Pressable>}
      {review ? <Review draft={review} /> : (
        <>
          {holding ? null : <Pressable accessibilityLabel="Stop and listen" accessibilityRole="button" hitSlop={8} onPress={() => void voice.finish()} style={styles.side}><PlayMark color={c.onFill} playing size={17} /></Pressable>}
          <Live holding={holding} voice={voice} />
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { alignItems: "center", flex: 1, flexDirection: "row", gap: 9, height: 40, overflow: "hidden" },
  bin: { alignItems: "center", backgroundColor: c.onFillSoft, borderRadius: 19, height: 38, justifyContent: "center", marginLeft: 1, width: 38 },
  pressed: { opacity: 0.6 },
  side: { alignItems: "center", height: 40, justifyContent: "center", width: 30 },
  dot: { backgroundColor: c.onFill, borderRadius: 5, height: 9, marginLeft: 13, width: 9 },
  timer: { color: c.onFill, fontFamily: fonts.semibold, fontSize: 14, fontVariant: ["tabular-nums"], marginRight: 8, minWidth: 34, textAlign: "right" },
  timerHolding: { marginRight: 22 },
  live: { alignItems: "center", flex: 1, flexDirection: "row", gap: 2, height: 28, justifyContent: "flex-end", overflow: "hidden" },
  liveBar: { backgroundColor: c.onFill, borderRadius: 2, width: 3 },
  reviewWave: { alignItems: "center", flex: 1, overflow: "hidden" },
}));
