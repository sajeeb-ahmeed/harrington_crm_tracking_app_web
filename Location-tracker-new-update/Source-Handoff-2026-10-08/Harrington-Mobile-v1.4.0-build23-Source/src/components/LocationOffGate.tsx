import Feather from "@expo/vector-icons/Feather";
import { useCallback, useEffect, useState, type PropsWithChildren } from "react";
import { AppState, Linking, Modal, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppStore } from "../state/store";
import { ensureLocationServicesOn, getTrackingPermissions, requestTrackingPermissions } from "../tracking/permissions";
import { Queue } from "../tracking/queue";
import { reconcileTracking } from "../tracking/service";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";
import { Dial } from "./Dial";
import { PrimaryButton } from "./ui";
import { useWorkday } from "./useWorkday";
import { timeOf } from "./workday";

const CHECK_EVERY_MS = 3_000;

type Problem = "LOCATION_OFF" | "PERMISSION" | null;

/**
 * Covers the app with a notice while a checked-in phone cannot be located. It
 * can be closed, because an employee must always be able to check out, and
 * returns the next time the app is opened.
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

  const visible = Boolean(checkedIn && problem && !closed);
  return (
    <>
      {children}
      <Modal animationType="fade" navigationBarTranslucent onRequestClose={() => setClosed(true)} statusBarTranslucent visible={visible}>
        {visible ? <Paused busy={busy} off={problem === "LOCATION_OFF"} onClose={() => setClosed(true)} onFix={() => void fix()} /> : null}
      </Modal>
    </>
  );
}

function lastRecorded(): string {
  try {
    const at = Date.parse(Queue.health().lastCapturedAt ?? "");
    return Number.isFinite(at) && Date.now() - at < 86_400_000 ? `last recorded ${timeOf(at)}` : "";
  } catch { return ""; }
}

function Paused({ off, busy, onFix, onClose }: { off: boolean; busy: boolean; onFix: () => void; onClose: () => void }) {
  const { worked, quarter } = useWorkday();
  const [last] = useState(lastRecorded);
  const c = useTheme();
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Dial now={quarter} size={220} worked={worked}>
          <Feather color={c.now} name="map-pin" size={38} />
          <Text allowFontScaling={false} style={styles.paused}>Paused</Text>
          {last ? <Text allowFontScaling={false} style={styles.last}>{last}</Text> : null}
        </Dial>
        <Text accessibilityRole="header" style={styles.title}>{off ? "Location is off" : "Location is not allowed"}</Text>
        <Text style={styles.body}>You are checked in, but your work is not being recorded. Your manager has been told.</Text>
        <Text style={styles.bangla}>{off ? "লোকেশন বন্ধ থাকায় আপনার কাজ রেকর্ড হচ্ছে না।" : "লোকেশনের অনুমতি না থাকায় আপনার কাজ রেকর্ড হচ্ছে না।"}</Text>
      </ScrollView>
      <View style={styles.actions}>
        <PrimaryButton label={off ? "Turn on Location" : "Allow Location"} loading={busy} onPress={onFix} />
        <PrimaryButton label="I need to check out" onPress={onClose} tone="bare" />
      </View>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, paddingVertical: 24 },
  paused: { color: c.text, fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24, marginTop: 8 },
  last: { color: c.muted, fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 18 },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 26, letterSpacing: -0.4, marginTop: 36, textAlign: "center" },
  body: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 23, marginTop: 10, textAlign: "center" },
  bangla: { color: c.text, fontSize: 16, lineHeight: 25, marginTop: 14, textAlign: "center" },
  actions: { gap: 2, paddingBottom: 14, paddingHorizontal: 20, paddingTop: 8 },
}));
