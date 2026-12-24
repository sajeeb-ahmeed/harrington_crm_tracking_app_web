import { useState } from "react";
import * as Updates from "expo-updates";
import { StyleSheet, Text, View } from "react-native";
import { ENV } from "../config/env";
import { fonts } from "../theme/typography";
import { syncAppUpdate, updateOffer, useAppUpdate } from "../updates/appUpdate";
import { runVisibleUpdate, startDownloadedUpdate } from "../updates/automaticUpdates";
import { checkMobileReleasePolicy } from "../updates/releasePolicy";
import { AppUpdateCard } from "./AppUpdateCard";
import { Card, FieldRow, PrimaryButton, colors } from "./ui";

const releasedAt = (date: Date) => date.toLocaleString("en-GB", { day: "numeric", hour: "numeric", hour12: true, minute: "2-digit", month: "short", year: "numeric" });

/**
 * Profile: the installed version and one button to update it. Updates arrive by
 * themselves; a version that needs installing shows its Install button here too.
 */
export function AppVersionCard() {
  const offer = useAppUpdate((state) => state.offer);
  const { currentlyRunning, isUpdatePending } = Updates.useUpdates();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (work: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try { setNotice(await work()); } catch { setNotice("The update could not continue. Please try again."); } finally { setBusy(false); }
  };

  const check = async () => {
    const decision = await checkMobileReleasePolicy();
    await syncAppUpdate(decision);
    if (updateOffer(decision)) return null;
    // Downloads a new online update and restarts into it by itself.
    const result = await runVisibleUpdate();
    if (result === "LATER") return "The new update starts the next time you open the app.";
    return decision && result === "CURRENT" ? "You have the latest version." : "Could not check for updates. Check your internet and try again.";
  };

  const startPending = async () => (await startDownloadedUpdate() ? null : "Finish the call or the check-out first, then try again.");

  return (
    <Card title="App version">
      <FieldRow label="Installed version" value={`${ENV.APP_VERSION} (build ${ENV.BUILD_NUMBER})`} />
      {currentlyRunning.createdAt ? <FieldRow label="Update released" value={releasedAt(currentlyRunning.createdAt)} last /> : null}
      {offer ? <AppUpdateCard inset /> : (
        <View style={styles.actions}>
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            {notice ?? (isUpdatePending ? "A new update is downloaded and ready." : "Updates arrive by themselves when you open the app.")}
          </Text>
          <PrimaryButton
            label={isUpdatePending ? "Update now" : "Check for updates"}
            loading={busy}
            onPress={() => void run(isUpdatePending ? startPending : check)}
            tone="secondary"
          />
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  actions: { gap: 12, marginTop: 12 },
  body: { color: colors.muted, fontFamily: fonts.regular, fontSize: 12, lineHeight: 19 },
});
