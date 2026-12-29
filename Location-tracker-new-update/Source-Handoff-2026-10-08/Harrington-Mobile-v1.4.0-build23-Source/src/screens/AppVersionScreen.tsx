import Feather from "@expo/vector-icons/Feather";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Updates from "expo-updates";
import { useState } from "react";
import { Text, View } from "react-native";
import { AppUpdateCard } from "../components/AppUpdateCard";
import { Page, PrimaryButton, Row } from "../components/ui";
import { ENV } from "../config/env";
import type { RootStackParamList } from "../navigation";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";
import { syncAppUpdate, updateOffer, useAppUpdate } from "../updates/appUpdate";
import { runVisibleUpdate, startDownloadedUpdate } from "../updates/automaticUpdates";
import { checkMobileReleasePolicy } from "../updates/releasePolicy";

const releasedAt = (date: Date) => date.toLocaleString("en-GB", { day: "numeric", hour: "numeric", hour12: true, minute: "2-digit", month: "short" });

/**
 * The installed version and one button to update it. Updates arrive by
 * themselves; a version that needs installing shows its Install button here too.
 */
export function AppVersionScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "AppVersion">) {
  const offer = useAppUpdate((state) => state.offer);
  const { currentlyRunning, isUpdatePending } = Updates.useUpdates();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const c = useTheme();
  const styles = useStyles();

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

  const ready = Boolean(offer) || isUpdatePending;
  return (
    <Page
      footer={offer ? null : <PrimaryButton label={isUpdatePending ? "Update now" : "Check for updates"} loading={busy} onPress={() => void run(isUpdatePending ? startPending : check)} tone={isUpdatePending ? "primary" : "secondary"} />}
      onBack={() => navigation.goBack()}
      title="App version"
    >
      <View style={styles.circle}><Feather color={c.ink} name={ready ? "download" : "check"} size={36} /></View>
      <Text style={styles.title}>{offer ? "New version ready" : isUpdatePending ? "Update ready" : "The app updates by itself"}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.body}>
        {notice ?? (offer ? "Install it here with one tap. You stay signed in." : isUpdatePending ? "It is already on this phone. The app restarts once and opens where you left it." : "New updates download when you open the app. Nothing to install.")}
      </Text>
      {offer ? <View style={styles.offer}><AppUpdateCard /></View> : null}
      <Row title="Installed version" value={`${ENV.APP_VERSION} (build ${ENV.BUILD_NUMBER})`} />
      {currentlyRunning.createdAt ? <Row last title="Last updated" value={releasedAt(currentlyRunning.createdAt)} /> : null}
    </Page>
  );
}

const useStyles = makeStyles((c) => ({
  circle: { alignItems: "center", alignSelf: "center", backgroundColor: c.tint, borderRadius: 48, height: 96, justifyContent: "center", marginTop: 34, width: 96 },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 24, letterSpacing: -0.3, marginTop: 24, textAlign: "center" },
  body: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, marginBottom: 26, marginTop: 6, textAlign: "center" },
  offer: { marginBottom: 14 },
}));
