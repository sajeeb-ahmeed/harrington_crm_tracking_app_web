import { useEffect, useRef } from "react";
import { Animated, View } from "react-native";
import type { ChatPerson } from "../types";
import { Avatar } from "./Avatar";
import { makeStyles } from "../../theme";

/** Three breathing dots where the next message will appear. */
export function TypingDots({ person }: { person: ChatPerson | null }) {
  const styles = useStyles();
  const wave = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(wave, { duration: 1_100, toValue: 1, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [wave]);
  return (
    <View accessibilityLabel={`${person?.name || "A colleague"} is typing`} accessible style={styles.row}>
      <Avatar name={person?.name || "Colleague"} photoKey={person?.photoKey} size={28} />
      <View style={styles.bubble}>
        {[0, 1, 2].map((dot) => (
          <Animated.View key={dot} style={[styles.dot, { opacity: wave.interpolate({ inputRange: [0, 0.12 + dot * 0.16, 0.28 + dot * 0.16, 0.44 + dot * 0.16, 1], outputRange: [0.35, 0.35, 1, 0.35, 0.35] }) }]} />
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { alignItems: "flex-end", flexDirection: "row", gap: 8, marginTop: 11 },
  bubble: { alignItems: "center", backgroundColor: c.surface, borderRadius: 20, flexDirection: "row", gap: 5, height: 38, paddingHorizontal: 15 },
  dot: { backgroundColor: c.muted, borderRadius: 4, height: 7, width: 7 },
}));
