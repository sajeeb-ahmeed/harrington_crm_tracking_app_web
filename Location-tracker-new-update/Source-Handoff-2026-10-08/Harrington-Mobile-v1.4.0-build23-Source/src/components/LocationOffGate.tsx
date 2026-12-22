import Feather from "@expo/vector-icons/Feather";
import { useCallback, useEffect, useState, type PropsWithChildren } from "react";
import { AppState, Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useAppStore } from "../state/store";
import { ensureLocationServicesOn, getTrackingPermissions, requestTrackingPermissions } from "../tracking/permissions";
import { reconcileTracking } from "../tracking/service";
import { fonts } from "../theme/typography";

const CHECK_EVERY_MS = 3_000;
// Android can blur views from version 12. Older phones get a denser tint, so
// the text stays readable without the frosted effect.
const CAN_BLUR = Platform.OS === "android" && Number(Platform.Version) >= 31;

type Problem = "LOCATION_OFF" | "PERMISSION" | null;

/**
 * Wraps the app and covers it with a frosted-glass notice while a checked-in
 * phone cannot be located. It can be closed,
 * because an employee must always be able to check out, and returns the next
 * time the app is opened.
 */
export function LocationOffGate({ children }: PropsWithChildren) {
  const checkedIn = useAppStore((state) => state.authenticated && state.attendanceCheckedIn);
  const [problem, setProblem] = useState<Problem>(null);
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    const permissions = await getTrackingPermissions().catch(() => null);
    if (!permissions) return;
    const next: Problem = !permissions.servicesEnabled ? "LOCATION_OFF" : !permissions.foreground ? "PERMISSION" : null;
    setProblem((current) => {
      if (current && !next) void reconcileTracking();
      return next;
    });
    if (!next) setClosed(false);
  }, []);

  useEffect(() => {
    if (!checkedIn) { setProblem(null); setClosed(false); return; }
    void check();
    const timer = setInterval(() => { if (AppState.currentState === "active") void check(); }, CHECK_EVERY_MS);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      setClosed(false);
      void check();
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [checkedIn, check]);

  const fix = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (problem === "LOCATION_OFF") {
        if (!(await ensureLocationServicesOn())) {
          await Linking.sendIntent("android.settings.LOCATION_SOURCE_SETTINGS").catch(() => undefined);
        }
      } else if (!(await requestTrackingPermissions()).foreground) {
        await Linking.openSettings();
      }
    } catch {
      // Android could not open the screen; the instructions stay visible.
    } finally {
      setBusy(false);
      void check();
    }
  };

  const off = problem === "LOCATION_OFF";
  const visible = Boolean(checkedIn && problem && !closed);
  return (
    <>
      <View style={styles.base}>
        <View style={[styles.app, visible && CAN_BLUR && styles.blurred]}>{children}</View>
      </View>
      <Modal animationType="fade" navigationBarTranslucent onRequestClose={() => setClosed(true)} statusBarTranslucent transparent visible={visible}>
        <View style={[styles.shade, !CAN_BLUR && styles.shadeDense]}>
          <View style={[styles.card, !CAN_BLUR && styles.cardDense]}>
            <View style={styles.halo}>
              <View style={styles.icon}><Feather color="#F7E3B8" name="map-pin" size={28} /></View>
            </View>
            <Text style={styles.eyebrow}>WORK SESSION PAUSED</Text>
            <Text style={styles.title}>{off ? "Location is off" : "Location is not allowed"}</Text>
            <View style={styles.rule} />
            <Text style={styles.body}>You are checked in, but your work is not being recorded. Your manager has been told.</Text>
            <Text style={styles.body}>আপনি চেক-ইন করা আছেন, কিন্তু Location বন্ধ থাকায় কাজ রেকর্ড হচ্ছে না। এখনই চালু করুন।</Text>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void fix()} style={({ pressed }) => [styles.primary, (pressed || busy) && styles.pressed]}>
              <Text style={styles.primaryText}>{off ? "Turn on Location" : "Allow Location"}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setClosed(true)} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
              <Text style={styles.secondaryText}>I need to check out</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

// Harrington emerald and brass. The card keeps enough of its own green for
// cream text to stay readable over light screens as well as dark ones.
const styles = StyleSheet.create({
  base: { backgroundColor: "#07120F", flex: 1, overflow: "hidden" },
  app: { flex: 1 },
  // A blur fades out at its own border, which showed as a pale frame around the
  // screen. Slightly enlarged, that border falls outside the screen.
  blurred: { filter: [{ blur: 14 }], transform: [{ scale: 1.1 }] },
  shade: {
    alignItems: "center",
    backgroundColor: "rgba(2,30,21,0.42)",
    experimental_backgroundImage: "radial-gradient(circle at 15% 12%, rgba(216,178,106,0.26), rgba(216,178,106,0) 48%), radial-gradient(circle at 88% 86%, rgba(0,111,69,0.5), rgba(0,111,69,0) 55%)",
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  shadeDense: { backgroundColor: "rgba(2,30,21,0.88)" },
  card: {
    alignItems: "center",
    backgroundColor: "rgba(4,52,37,0.56)",
    borderColor: "rgba(255,255,255,0.26)",
    borderRadius: 30,
    borderWidth: 1,
    boxShadow: "0 24px 60px rgba(0,0,0,0.38), inset 0 1px 1px rgba(255,255,255,0.45), inset 0 -18px 36px rgba(216,178,106,0.08)",
    experimental_backgroundImage: "linear-gradient(155deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.07) 34%, rgba(255,255,255,0.02) 62%, rgba(216,178,106,0.14) 100%)",
    maxWidth: 440,
    overflow: "hidden",
    paddingBottom: 20,
    paddingHorizontal: 26,
    paddingTop: 30,
    width: "100%",
  },
  cardDense: { backgroundColor: "rgba(4,52,37,0.9)" },
  halo: { alignItems: "center", backgroundColor: "rgba(216,178,106,0.14)", borderColor: "rgba(216,178,106,0.30)", borderRadius: 46, borderWidth: 1, height: 92, justifyContent: "center", width: 92 },
  icon: { alignItems: "center", backgroundColor: "rgba(216,178,106,0.30)", borderColor: "rgba(255,235,190,0.60)", borderRadius: 33, borderWidth: 1, height: 66, justifyContent: "center", width: 66 },
  eyebrow: { color: "#E3C382", fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1.6, marginTop: 20, textAlign: "center" },
  title: { color: "#FBF8F0", fontFamily: fonts.bold, fontSize: 25, marginTop: 8, textAlign: "center" },
  rule: { backgroundColor: "#D8B26A", borderRadius: 1, height: 2, marginBottom: 4, marginTop: 14, width: 38 },
  body: { color: "#EAF0EC", fontFamily: fonts.medium, fontSize: 15, lineHeight: 23, marginTop: 10, textAlign: "center" },
  primary: { alignItems: "center", backgroundColor: "#D8B26A", borderColor: "rgba(255,235,190,0.70)", borderRadius: 18, borderWidth: 1, justifyContent: "center", marginTop: 24, minHeight: 56, width: "100%" },
  primaryText: { color: "#073025", fontFamily: fonts.bold, fontSize: 17 },
  secondary: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.08)", borderColor: "rgba(255,255,255,0.22)", borderRadius: 18, borderWidth: 1, justifyContent: "center", marginTop: 12, minHeight: 50, width: "100%" },
  secondaryText: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 15 },
  pressed: { opacity: 0.78 },
});
