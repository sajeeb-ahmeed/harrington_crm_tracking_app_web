import { useEffect, useState } from "react";
import { ActivityIndicator, Image, StyleSheet, Text, View } from "react-native";
import * as Updates from "expo-updates";
import { colors } from "./ui";
import { fonts } from "../theme/typography";
import {
  getVisibleUpdatePhase,
  subscribeVisibleUpdatePhase,
  type VisibleUpdatePhase,
} from "../updates/automaticUpdates";

/**
 * Covers the app while an update is checked for, downloaded (0-100%) and
 * started. It renders nothing the rest of the time.
 */
export function UpdateOverlay() {
  const [phase, setPhase] = useState<VisibleUpdatePhase>(getVisibleUpdatePhase());
  const { downloadProgress } = Updates.useUpdates();

  useEffect(() => subscribeVisibleUpdatePhase(setPhase), []);

  if (phase === "idle") return null;

  const percent = Math.max(0, Math.min(100, Math.round((downloadProgress ?? 0) * 100)));
  const label = phase === "checking"
    ? "Checking for updates…"
    : phase === "downloading"
      ? `Downloading update… ${percent}%`
      : "Starting the new version…";

  return (
    <View accessibilityLiveRegion="polite" accessibilityRole="progressbar" style={styles.cover}>
      <Image
        accessibilityLabel="Harrington"
        resizeMode="contain"
        source={require("../../assets/harrington-wordmark.png")}
        style={styles.wordmark}
      />
      <ActivityIndicator color={colors.green} size="large" />
      <Text style={styles.label}>{label}</Text>
      {phase === "checking" ? null : (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${phase === "applying" ? 100 : percent}%` }]} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    backgroundColor: colors.paper,
    justifyContent: "center",
    paddingHorizontal: 32,
    zIndex: 1000,
    elevation: 1000,
  },
  wordmark: { height: 54, marginBottom: 28, maxWidth: 292, tintColor: colors.deepGreen, width: "78%" },
  label: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 14, marginTop: 16 },
  track: { backgroundColor: colors.line, borderRadius: 4, height: 8, marginTop: 14, maxWidth: 280, overflow: "hidden", width: "80%" },
  fill: { backgroundColor: colors.green, borderRadius: 4, height: 8 },
});
