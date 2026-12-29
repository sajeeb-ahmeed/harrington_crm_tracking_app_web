import * as Device from "expo-device";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";
import { AppState, Platform, Text, View } from "react-native";
import { closingStopsTracking } from "../calls/nativeCalling";
import { getNativeReliabilityEvidence, lastBackgroundStopAt, openAppSettings, requestBatteryReliability } from "../tracking/nativeReliability";
import { makeStyles } from "../theme";
import { fonts } from "../theme/typography";
import { Notice, TextButton } from "./ui";
import { timeOf } from "./workday";

// Android phone makers stop background apps to save battery, which pauses the
// work-session location service until the app is opened again. This card shows
// only while checked in, never blocks check-in, and walks the employee through
// the settings that keep tracking alive on their phone.

const OEM_TIP_DONE_KEY = "harrington.reliability.oemTipDone.v1";

type Check = { batteryOk: boolean; backgroundOk: boolean; closingOk: boolean; oemTipDone: boolean; stoppedAt: number };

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
  const [evidence, background, oemTipDone, stopsOnClose] = await Promise.all([
    getNativeReliabilityEvidence().catch(() => null),
    Location.getBackgroundPermissionsAsync().catch(() => null),
    SecureStore.getItemAsync(OEM_TIP_DONE_KEY).catch(() => null),
    closingStopsTracking(),
  ]);
  const stoppedAt = await lastBackgroundStopAt(evidence).catch(() => 0);
  // "Done" is a time. Older versions stored "1", which counts as long ago.
  const doneAt = oemTipDone === "1" ? 1 : Number(oemTipDone) || 0;
  return {
    batteryOk: !evidence || (evidence.batteryOptimizationExempt === true && evidence.backgroundRestricted !== true),
    backgroundOk: background?.granted === true,
    closingOk: !stopsOnClose,
    // The guide comes back when the phone stopped tracking after "Done".
    oemTipDone: doneAt > 0 && stoppedAt <= doneAt,
    stoppedAt,
  };
}

/** What Android still needs before the app may record with the screen off; null while it is being read. */
export function useReliability(active: boolean) {
  const [check, setCheck] = useState<Check | null>(null);
  const refresh = useCallback(() => { void readCheck().then(setCheck); }, []);
  useEffect(() => {
    if (!active || Platform.OS !== "android") return;
    refresh();
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") refresh(); });
    return () => subscription.remove();
  }, [active, refresh]);
  const tip = oemTip();
  const showTip = Boolean(tip && check && !check.oemTipDone);
  return { check, refresh, tip, showTip, ready: Boolean(check?.batteryOk && check.backgroundOk && check.closingOk) };
}

export function TrackingReliabilityCard({ visible }: { visible: boolean }) {
  const { check, refresh, tip, showTip, ready } = useReliability(visible);
  const [busy, setBusy] = useState(false);
  const styles = useStyles();
  if (!visible || !check || (ready && !showTip)) return null;

  const powerOk = check.batteryOk && check.backgroundOk && !showTip;
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try { await work(); } catch { /* optional system screens */ } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <Notice icon={powerOk ? "phone" : "battery-charging"} title={powerOk ? "Keep recording when the app is closed" : "Keep recording with the screen off"} tone="warning">
      {powerOk ? null : <Text style={styles.body}>Your phone may stop apps to save battery. These settings keep your work recorded.</Text>}
      <View style={styles.steps}>
        {check.batteryOk ? null : <TextButton disabled={busy} label="1. Allow running in background" onPress={() => void run(() => requestBatteryReliability({ force: true }))} />}
        {check.backgroundOk ? null : <TextButton disabled={busy} label={`${check.batteryOk ? "1" : "2"}. Location: choose “Allow all the time”`} onPress={() => void run(() => Location.requestBackgroundPermissionsAsync())} />}
      </View>
      {check.closingOk ? null : (
        <>
          <Text style={styles.body}>Closing the app stops the recording on this phone. In app settings, tap Permissions, then Phone, then Don’t allow. Calls in this app keep working.</Text>
          <TextButton disabled={busy} label="Open app settings" onPress={() => void run(openAppSettings)} />
        </>
      )}
      {showTip ? (
        <>
          {check.stoppedAt > 0 ? <Text style={styles.stopped}>Your phone stopped Harrington Field in the background at {timeOf(check.stoppedAt)}. Please check these settings again.</Text> : null}
          <Text style={styles.body}>{tip}</Text>
          <View style={styles.actions}>
            <TextButton disabled={busy} label="Open app settings" onPress={() => void run(() => openAppSettings())} />
            <TextButton disabled={busy} label="Done" onPress={() => void run(() => SecureStore.setItemAsync(OEM_TIP_DONE_KEY, String(Date.now())))} />
          </View>
        </>
      ) : null}
    </Notice>
  );
}

const useStyles = makeStyles((c) => ({
  body: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 20 },
  stopped: { color: c.text, fontFamily: fonts.medium, fontSize: 13.5, lineHeight: 20, marginBottom: 4 },
  steps: { marginVertical: 4 },
  actions: { flexDirection: "row", gap: 20, marginTop: 4 },
}));
