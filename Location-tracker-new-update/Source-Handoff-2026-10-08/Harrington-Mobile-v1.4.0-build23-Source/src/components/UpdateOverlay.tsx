import { useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, AppState, Text, View } from "react-native";
import * as Updates from "expo-updates";
import { TextButton, Wordmark } from "./ui";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";
import {
  dismissVisibleUpdate,
  getVisibleUpdatePhase,
  subscribeVisibleUpdatePhase,
} from "../updates/automaticUpdates";

/**
 * Covers the app while an update is checked for, downloaded (0-100%) and
 * started. It renders nothing the rest of the time. Each phase has a time
 * limit and "Continue" always opens the app, so the screen can never stay up.
 */
export function UpdateOverlay() {
  // Reads the phase on every render, so a change can never be missed.
  const phase = useSyncExternalStore(subscribeVisibleUpdatePhase, getVisibleUpdatePhase);
  const { downloadProgress } = Updates.useUpdates();
  const [, setTick] = useState(0);
  const c = useTheme();
  const styles = useStyles();

  // Re-check once a second while shown, and on return to the app: a phase past
  // its limit then disappears even if nothing else happens.
  useEffect(() => {
    if (phase === "idle") return;
    const timer = setInterval(() => setTick((value) => value + 1), 1_000);
    const subscription = AppState.addEventListener("change", () => setTick((value) => value + 1));
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [phase]);

  if (phase === "idle") return null;

  const percent = Math.max(0, Math.min(100, Math.round((downloadProgress ?? 0) * 100)));
  const label = phase === "checking"
    ? "Checking for updates…"
    : phase === "downloading"
      ? `Downloading update… ${percent}%`
      : "Starting the new version…";

  return (
    <View accessibilityLiveRegion="polite" accessibilityRole="progressbar" style={styles.cover}>
      <Wordmark height={38} />
      <ActivityIndicator color={c.ink} size="small" style={styles.spinner} />
      <Text style={styles.label}>{label}</Text>
      {phase === "checking" ? null : (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${phase === "applying" ? 100 : percent}%` }]} />
        </View>
      )}
      {phase === "applying" ? null : <View style={styles.skip}><TextButton centered label="Continue" onPress={dismissVisibleUpdate} /></View>}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  cover: { alignItems: "center", backgroundColor: c.bg, bottom: 0, elevation: 1000, justifyContent: "center", left: 0, paddingHorizontal: 32, position: "absolute", right: 0, top: 0, zIndex: 1000 },
  spinner: { marginTop: 28 },
  // As wide as the screen: Android measures these words before their font is ready.
  label: { alignSelf: "stretch", color: c.text, fontFamily: fonts.medium, fontSize: 15, marginTop: 14, textAlign: "center" },
  track: { backgroundColor: c.tick, borderRadius: 3, height: 6, marginTop: 16, maxWidth: 260, overflow: "hidden", width: "80%" },
  fill: { backgroundColor: c.fill, borderRadius: 3, height: 6 },
  skip: { alignSelf: "stretch", marginTop: 26 },
}));
