import { memo, useEffect, useMemo, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";

export const WAVE_WIDTH = 126;
const HEIGHT = 28;
const BAR = 3;
/** Fewer than a message carries, so each one is easy to see and to aim at. */
const SHOWN = 26;

const shorten = (bars: number[]) => bars.length <= SHOWN ? bars
  : Array.from({ length: SHOWN }, (_, index) => Math.max(...bars.slice(Math.floor(index * bars.length / SHOWN), Math.floor((index + 1) * bars.length / SHOWN))));

const Bars = memo(function Bars({ bars, color }: { bars: number[]; color: string }) {
  return <View style={styles.bars}>{bars.map((bar, index) => <View key={index} style={[styles.bar, { backgroundColor: color, height: 4 + (bar / 15) * (HEIGHT - 6) }]} />)}</View>;
});

type Props = {
  bars: number[];
  /** 0..1 of the message that has been heard. */
  progress: number;
  playing: boolean;
  color: string;
  track: string;
  onSeek?: (fraction: number) => void;
};

/** The sound's shape. The heard part is a second, brighter copy uncovered from the left. */
export function Waveform({ bars, progress, playing, color, track, onSeek }: Props) {
  const shown = useMemo(() => shorten(bars), [bars]);
  const heard = useRef(new Animated.Value(progress)).current;
  useEffect(() => {
    // Moves evenly between two position reports instead of jumping.
    if (playing) Animated.timing(heard, { duration: 90, easing: Easing.linear, toValue: progress, useNativeDriver: true }).start();
    else heard.setValue(progress);
  }, [heard, playing, progress]);
  const cover = heard.interpolate({ inputRange: [0, 1], outputRange: [-WAVE_WIDTH, 0] });
  const counter = heard.interpolate({ inputRange: [0, 1], outputRange: [WAVE_WIDTH, 0] });
  const seek = (event: { nativeEvent: { locationX: number } }) => onSeek?.(Math.min(1, Math.max(0, event.nativeEvent.locationX / WAVE_WIDTH)));
  return (
    <View
      hitSlop={{ bottom: 8, top: 8 }}
      onMoveShouldSetResponder={() => Boolean(onSeek)}
      onResponderGrant={seek}
      onResponderMove={seek}
      onResponderTerminationRequest={() => false}
      onStartShouldSetResponder={() => Boolean(onSeek)}
      style={styles.wave}
    >
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Bars bars={shown} color={track} />
        <Animated.View style={[styles.cover, { transform: [{ translateX: cover }] }]}>
          <Animated.View style={{ transform: [{ translateX: counter }], width: WAVE_WIDTH }}><Bars bars={shown} color={color} /></Animated.View>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wave: { height: HEIGHT, width: WAVE_WIDTH },
  bars: { alignItems: "center", flexDirection: "row", height: HEIGHT, justifyContent: "space-between", width: WAVE_WIDTH },
  bar: { borderRadius: BAR, width: BAR },
  cover: { height: HEIGHT, left: 0, overflow: "hidden", position: "absolute", top: 0, width: WAVE_WIDTH },
});
