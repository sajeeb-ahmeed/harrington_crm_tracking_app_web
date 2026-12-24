import Feather from "@expo/vector-icons/Feather";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { fonts } from "../theme/typography";
import { useAppStore } from "../state/store";
import { downloadUpdate, hasNativeUpdater, installUpdate, refreshUpdateStatus, useAppUpdate } from "../updates/appUpdate";

/** Offers a newer app version. `required` is the full-screen gate for a refused version; `inset` only fits it inside another card. */
export function AppUpdateCard({ required = false, inset = false }: { required?: boolean; inset?: boolean }) {
  return hasNativeUpdater() ? <AutomaticUpdateCard inset={inset} required={required} /> : <BrowserUpdateCard inset={inset} required={required} />;
}

/** Builds before 1.5.3 cannot install an update themselves: one last time through the browser. */
function BrowserUpdateCard({ required, inset }: { required: boolean; inset: boolean }) {
  const offer = useAppUpdate((state) => state.offer);
  const checkedIn = useAppStore((state) => state.attendanceCheckedIn);
  if (!offer) return null;
  const blocked = checkedIn && !required;
  return (
    <View style={[styles.card, (required || inset) && styles.cardRequired]}>
      <View style={styles.titleRow}>
        <Feather color="#D8B26A" name="download" size={15} />
        <Text style={styles.title}>New version {offer.version}</Text>
      </View>
      <Text style={styles.body}>
        {blocked
          ? "A new version is ready. It will not interrupt your work: update after you check out."
          : "Download it, open the file and tap Install. Do not remove the old app; you stay signed in. After this, updates arrive by themselves."}
      </Text>
      {blocked ? null : (
        <Pressable accessibilityRole="button" onPress={() => void Linking.openURL(offer.url)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text style={styles.actionText}>Download update</Text>
          <Feather color="#D8B26A" name="chevron-right" size={16} />
        </Pressable>
      )}
    </View>
  );
}

function AutomaticUpdateCard({ required, inset }: { required: boolean; inset: boolean }) {
  const offer = useAppUpdate((state) => state.offer);
  const status = useAppUpdate((state) => state.status);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const awaitingPermission = useRef(false);

  const install = async () => {
    const result = await installUpdate(required);
    awaitingPermission.current = result === "PERMISSION";
  };
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try { await work(); } catch { setNotice("The update could not continue. Please try again."); } finally { setBusy(false); }
  };

  useEffect(() => {
    if (!offer) return;
    void refreshUpdateStatus();
    const timer = setInterval(() => { if (AppState.currentState === "active") void refreshUpdateStatus(); }, 3_000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      void refreshUpdateStatus().then((latest) => {
        // Back from "Install unknown apps": carry on with the tap already made.
        if (!awaitingPermission.current) return;
        awaitingPermission.current = false;
        if (latest?.canInstall) void run(install);
      });
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [offer, required]);

  if (!offer || !status) return null;
  const blocked = status.checkedIn && !required;
  const error = notice ?? status.error;
  const ready = status.state === "READY";
  const body = ready
    ? blocked
      ? "Downloaded. It will not interrupt your work: install it after you check out."
      : status.canInstall
        ? "Downloaded and ready. The app closes for a few seconds while it updates; you stay signed in."
        : "Downloaded. The first time, your phone asks you to allow updates from Harrington Field: turn the switch on, then come back."
    : status.state === "DOWNLOADING"
      ? `Downloading… ${status.progress}%. You can keep working.`
      : status.state === "FAILED"
        ? "The download did not finish. Check your connection and try again."
        : "It downloads by itself on Wi-Fi. You can also download it now with mobile data (about 35 MB).";
  const action = ready
    ? blocked ? null : { label: "Install update", press: install }
    : status.state === "DOWNLOADING" ? null
      : { label: status.state === "FAILED" ? "Try again" : "Download now", press: () => downloadUpdate(true) };

  return (
    <View style={[styles.card, (required || inset) && styles.cardRequired]}>
      <View style={styles.titleRow}>
        <Feather color="#D8B26A" name="download" size={15} />
        <Text style={styles.title}>New version {offer.version}</Text>
      </View>
      <Text style={styles.body}>{body}</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {action ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void run(action.press)} style={({ pressed }) => [styles.action, (pressed || busy) && styles.pressed]}>
          <Text style={styles.actionText}>{action.label}</Text>
          <Feather color="#D8B26A" name="chevron-right" size={16} />
        </Pressable>
      ) : null}
      {error || status.state === "FAILED" ? (
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(offer.url)} style={styles.link}>
          <Text style={styles.linkText}>Download in the browser instead</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "rgba(32,42,36,0.94)", borderColor: "rgba(216,178,106,0.30)", borderRadius: 14, borderWidth: 1, marginHorizontal: 24, marginTop: 14, padding: 13 },
  cardRequired: { backgroundColor: "#202A24", marginHorizontal: 0, marginTop: 20 },
  titleRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  title: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  body: { color: "#AEB9B4", fontFamily: fonts.regular, fontSize: 11, lineHeight: 17, marginTop: 6 },
  error: { color: "#F2C9C4", fontFamily: fonts.medium, fontSize: 11, lineHeight: 17, marginTop: 6 },
  action: { alignItems: "center", borderColor: "rgba(216,178,106,0.28)", borderRadius: 10, borderWidth: 1, flexDirection: "row", justifyContent: "space-between", marginTop: 9, minHeight: 44, paddingHorizontal: 12 },
  actionText: { color: "#F4F1E9", flex: 1, fontFamily: fonts.medium, fontSize: 12 },
  link: { alignItems: "center", marginTop: 8, padding: 6 },
  linkText: { color: "#D8B26A", fontFamily: fonts.medium, fontSize: 11 },
  pressed: { opacity: 0.75 },
});
