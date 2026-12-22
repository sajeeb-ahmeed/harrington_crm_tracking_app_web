import Feather from "@expo/vector-icons/Feather";
import * as Device from "expo-device";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { getNativeReliabilityEvidence, lastBackgroundStopAt, openAppSettings, requestBatteryReliability } from "../tracking/nativeReliability";
import { fonts } from "../theme/typography";

// Android phone makers stop background apps to save battery, which pauses the
// work-session location service until the app is opened again. This card shows
// only while checked in, never blocks check-in, and walks the employee through
// the settings that keep tracking alive on their phone.

const OEM_TIP_DONE_KEY = "harrington.reliability.oemTipDone.v1";

type Check = { batteryOk: boolean; backgroundOk: boolean; oemTipDone: boolean; stoppedAt: number };

function oemTip(): string | null {
  const maker = `${Device.manufacturer ?? ""} ${Device.brand ?? ""}`.toLowerCase();
  if (/xiaomi|redmi|poco/.test(maker)) return "Xiaomi/Redmi: App info → turn ON Autostart, then Battery saver → No restrictions.";
  if (/oppo|realme|oneplus/.test(maker)) return "Oppo/Realme: App info → Battery usage → allow background activity and Auto launch.";
  if (/vivo|iqoo/.test(maker)) return "Vivo: App info → Battery → Background power consumption → Allow (or High background power consumption → Allow). Turn on Autostart. In Recent apps, pull Harrington Field down to lock it.";
  if (/huawei|honor/.test(maker)) return "Huawei/Honor: App launch → turn off Manage automatically, allow Auto-launch and Run in background.";
  if (/samsung/.test(maker)) return "Samsung: App info → Battery → Unrestricted. Also remove Harrington Field from Sleeping apps.";
  if (/tecno|infinix|itel|transsion/.test(maker)) return "Tecno/Infinix: Phone Master → App auto-start → allow Harrington Field. App info → Battery → No restrictions. In Recent apps, lock Harrington Field.";
  return null;
}

async function readCheck(): Promise<Check> {
  const [evidence, background, oemTipDone] = await Promise.all([
    getNativeReliabilityEvidence().catch(() => null),
    Location.getBackgroundPermissionsAsync().catch(() => null),
    SecureStore.getItemAsync(OEM_TIP_DONE_KEY).catch(() => null),
  ]);
  const stoppedAt = await lastBackgroundStopAt(evidence).catch(() => 0);
  // "Done" is a time. Older versions stored "1", which counts as long ago.
  const doneAt = oemTipDone === "1" ? 1 : Number(oemTipDone) || 0;
  return {
    batteryOk: !evidence || (evidence.batteryOptimizationExempt === true && evidence.backgroundRestricted !== true),
    backgroundOk: background?.granted === true,
    // The guide comes back when the phone stopped tracking after "Done".
    oemTipDone: doneAt > 0 && stoppedAt <= doneAt,
    stoppedAt,
  };
}

export function TrackingReliabilityCard({ visible }: { visible: boolean }) {
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const tip = oemTip();

  const refresh = useCallback(() => { void readCheck().then(setCheck); }, []);
  useEffect(() => {
    if (!visible || Platform.OS !== "android") return;
    refresh();
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") refresh(); });
    return () => subscription.remove();
  }, [visible, refresh]);

  if (!visible || Platform.OS !== "android" || !check) return null;
  const showTip = Boolean(tip) && !check.oemTipDone;
  if (check.batteryOk && check.backgroundOk && !showTip) return null;

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try { await work(); } catch { /* optional system screens */ } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.titleRow}>
        <Feather color="#D8B26A" name="battery-charging" size={15} />
        <Text style={styles.title}>Keep location sharing reliable</Text>
      </View>
      <Text style={styles.body}>
        Your phone may pause background apps to save battery. These settings keep your work session visible to your manager. Battery use stays low: the app sends updates less often while you stay in one place.
      </Text>

      {!check.batteryOk ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void run(() => requestBatteryReliability({ force: true }))} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text style={styles.actionText}>1. Allow running in background</Text>
          <Feather color="#D8B26A" name="chevron-right" size={16} />
        </Pressable>
      ) : null}

      {!check.backgroundOk ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void run(() => Location.requestBackgroundPermissionsAsync())} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text style={styles.actionText}>{check.batteryOk ? "1" : "2"}. Location: choose “Allow all the time”</Text>
          <Feather color="#D8B26A" name="chevron-right" size={16} />
        </Pressable>
      ) : null}

      {showTip ? (
        <View style={styles.tip}>
          {check.stoppedAt > 0 ? (
            <Text style={styles.stopText}>
              Your phone stopped Harrington Field in the background at {new Date(check.stoppedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Please check these settings again.
            </Text>
          ) : null}
          <Text style={styles.tipText}>{tip}</Text>
          <View style={styles.tipActions}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void run(() => openAppSettings())} style={({ pressed }) => [styles.tipButton, pressed && styles.pressed]}>
              <Text style={styles.tipButtonText}>Open app settings</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void run(() => SecureStore.setItemAsync(OEM_TIP_DONE_KEY, String(Date.now())))} style={({ pressed }) => [styles.tipButton, pressed && styles.pressed]}>
              <Text style={styles.tipButtonText}>Done</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "rgba(32,42,36,0.94)", borderColor: "rgba(216,178,106,0.30)", borderRadius: 14, borderWidth: 1, marginHorizontal: 24, marginTop: 14, padding: 13 },
  titleRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  title: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  body: { color: "#AEB9B4", fontFamily: fonts.regular, fontSize: 11, lineHeight: 17, marginTop: 6 },
  action: { alignItems: "center", borderColor: "rgba(216,178,106,0.28)", borderRadius: 10, borderWidth: 1, flexDirection: "row", justifyContent: "space-between", marginTop: 9, minHeight: 44, paddingHorizontal: 12 },
  actionText: { color: "#F4F1E9", flex: 1, fontFamily: fonts.medium, fontSize: 12 },
  tip: { borderTopColor: "rgba(216,178,106,0.16)", borderTopWidth: 1, marginTop: 10, paddingTop: 9 },
  stopText: { color: "#F2C879", fontFamily: fonts.medium, fontSize: 11, lineHeight: 17, marginBottom: 6 },
  tipText: { color: "#CDE4D8", fontFamily: fonts.regular, fontSize: 11, lineHeight: 17 },
  tipActions: { flexDirection: "row", gap: 8, marginTop: 8 },
  tipButton: { alignItems: "center", borderColor: "rgba(216,178,106,0.28)", borderRadius: 10, borderWidth: 1, justifyContent: "center", minHeight: 40, paddingHorizontal: 12 },
  tipButtonText: { color: "#D8B26A", fontFamily: fonts.medium, fontSize: 12 },
  pressed: { opacity: 0.75 },
});
