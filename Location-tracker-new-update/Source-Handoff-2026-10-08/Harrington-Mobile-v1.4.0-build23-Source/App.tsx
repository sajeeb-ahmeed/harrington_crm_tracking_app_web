import { useEffect, useState } from "react";
import { useFonts } from "expo-font";
import { ActivityIndicator, AppState, Image, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { refresh } from "./src/api/auth";
import { DevicePreferences, Session } from "./src/auth/session";
import { colors } from "./src/components/ui";
import { ENV } from "./src/config/env";
import { CallProvider } from "./src/calls/CallProvider";
import { registerIncomingCallBackgroundTask } from "./src/calls/backgroundIncomingCall";
import { AppNavigation } from "./src/navigation";
import { useAppStore } from "./src/state/store";
import { fontAssets, fonts } from "./src/theme/typography";
import { OfflineQueue } from "./src/sync/offlineQueue";
import { startAppMutationMonitor, stopAppMutationMonitor } from "./src/sync/service";
import { AppUpdateCard } from "./src/components/AppUpdateCard";
import { LocationOffGate } from "./src/components/LocationOffGate";
import { syncAppUpdate, updateOffer } from "./src/updates/appUpdate";
import { applyAvailableUpdate, runVisibleUpdate, VISIBLE_RESUME_AFTER_MS } from "./src/updates/automaticUpdates";
import { UpdateOverlay } from "./src/components/UpdateOverlay";
import { checkMobileReleasePolicy, type MobileReleaseDecision } from "./src/updates/releasePolicy";
import { configureNotificationInfrastructure, configureNotificationPresentation, registerPushNotifications } from "./src/notifications/service";
import { Queue } from "./src/tracking/queue";
import {
  configureBackgroundTasks,
  startPolicyMonitor,
  stopTrackingForLogout,
} from "./src/tracking/service";
import { restoredWorkSession } from "./src/tracking/workSessionSnapshot";
import { flushPerformanceEvents, installGlobalCrashTelemetry } from "./src/telemetry/performance";

export default function App() {
  configureNotificationPresentation();
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const [startupDeadlineReached, setStartupDeadlineReached] = useState(false);
  const [releaseDecision, setReleaseDecision] = useState<MobileReleaseDecision | null>(null);
  const bootstrapped = useAppStore((state) => state.bootstrapped);
  const authenticated = useAppStore((state) => state.authenticated);
  const consented = useAppStore((state) => state.consented);
  const set = useAppStore((state) => state.set);

  useEffect(() => installGlobalCrashTelemetry(), []);

  useEffect(() => {
    void registerIncomingCallBackgroundTask();
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    void flushPerformanceEvents();
    const timer = setInterval(() => void flushPerformanceEvents(), 60_000);
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") void flushPerformanceEvents(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [authenticated]);

  useEffect(() => {
    // Every open: check visibly (spinner, then 0-100% when an update exists).
    void runVisibleUpdate();
    let backgroundSince: number | null = null;
    const checkRelease = () => void checkMobileReleasePolicy().then((decision) => {
      setReleaseDecision(decision);
      return syncAppUpdate(decision);
    });
    checkRelease();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") backgroundSince = Date.now();
      if (state === "active") {
        const away = backgroundSince === null ? 0 : Date.now() - backgroundSince;
        backgroundSince = null;
        if (away >= VISIBLE_RESUME_AFTER_MS) void runVisibleUpdate();
        else void applyAvailableUpdate();
        checkRelease();
      }
    });
    const periodicUpdateCheck = setInterval(() => {
      if (AppState.currentState === "active") {
        void applyAvailableUpdate();
        checkRelease();
      }
    }, 15 * 60_000);
    return () => {
      subscription.remove();
      clearInterval(periodicUpdateCheck);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    const startupDeadline = setTimeout(() => {
      if (!mounted) return;
      setStartupDeadlineReached(true);
      // Secure storage and font loading should never hold the employee on a
      // blank startup screen indefinitely. The signed-out shell is the safe
      // fallback while recovery is allowed to finish in the background.
      if (!useAppStore.getState().bootstrapped) {
        set({ bootstrapped: true });
      }
    }, 5_000);
    void (async () => {
      try {
        const [account, authNotice] = await Promise.all([
          Session.getAccount(),
          Session.getAuthNotice(),
        ]);
        if (!account) {
          await stopTrackingForLogout();
          if (!mounted) return;
          set({
            account: null,
            authenticated: false,
            authNotice,
            bootstrapped: true,
            consented: false,
            mutationQueueCount: OfflineQueue.count(),
            queueCount: Queue.count(),
          });
          return;
        }

        const [consent, retainedRefresh] = await Promise.all([
          DevicePreferences.getConsent(account.id),
          Session.getRefresh(),
        ]);
        const authenticatedNow = Boolean(retainedRefresh);
        if (!authenticatedNow) await stopTrackingForLogout();
        if (!mounted) return;
        // Restore the locally authenticated shell immediately. Token refresh is
        // then reconciled in the background so a slow network cannot block app
        // launch or hide the user's work-session state.
        set({
          account: authenticatedNow ? account : null,
          authenticated: authenticatedNow,
          bootstrapped: true,
          consented: authenticatedNow && Boolean(consent),
          queueCount: Queue.count(),
          mutationQueueCount: OfflineQueue.count(),
          authNotice,
          // Without internet the server cannot say it, so show the saved session.
          ...(authenticatedNow ? restoredWorkSession(account.id) : {}),
        });
        if (!authenticatedNow) return;

        const refreshed = await refresh();
        // A network-only refresh failure keeps the secure refresh token. Preserve
        // the signed-in shell so tracking status remains visible offline; a 401
        // clears the token and therefore fails this check.
        if (!refreshed && !(await Session.getRefresh())) {
          await stopTrackingForLogout();
          if (!mounted) return;
          set({ account: null, authenticated: false, consented: false });
        }
      } catch (error) {
        if (!mounted) return;
        set({
          authenticated: false,
          account: null,
          bootstrapped: true,
          consented: false,
          authNotice: await Session.getAuthNotice(),
          trackingError:
            error instanceof Error
              ? `Startup recovery: ${error.message}`
              : "Startup recovery was required.",
        });
      }
    })();
    return () => {
      mounted = false;
      clearTimeout(startupDeadline);
    };
  }, [set]);

  useEffect(() => {
    if (!authenticated || !consented) return;
    let cancelled = false;
    void configureBackgroundTasks()
      .catch((error) => {
        set({
          trackingError:
            error instanceof Error
              ? error.message
              : "Background location could not be initialized.",
        });
      })
      .finally(() => {
        // Attendance still needs to reconcile when a device cannot provide a
        // background service. Reconciliation reports the capability warning
        // in the UI instead of allowing an unhandled native promise rejection.
        if (!cancelled) startPolicyMonitor();
      });
    return () => {
      cancelled = true;
    };
  }, [authenticated, consented, set]);

  useEffect(() => {
    if (!authenticated) {
      stopAppMutationMonitor();
      return;
    }
    startAppMutationMonitor();
    return stopAppMutationMonitor;
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated || !consented) return;
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshing = false;
    const register = async () => {
      if (refreshing || stopped) return;
      refreshing = true;
      try {
        await configureNotificationInfrastructure();
        await registerPushNotifications();
      } catch {
        if (!stopped) retryTimer = setTimeout(() => void register(), 60_000);
      } finally {
        refreshing = false;
      }
    };
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      // Expo tokens can rotate and Android notification channels can be reset by
      // an OS/app update. Reconcile both whenever the employee returns to work.
      if (state === "active") void register();
    });
    const periodicRegistration = setInterval(() => void register(), 6 * 60 * 60_000);
    void register();
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(periodicRegistration);
      appStateSubscription.remove();
    };
  }, [authenticated, consented]);

  if (
    (!bootstrapped || (!fontsLoaded && !fontError)) &&
    !startupDeadlineReached
  ) {
    return (
      <View style={styles.boot}>
        <Image
          accessibilityLabel="Harrington"
          resizeMode="contain"
          source={require("./assets/harrington-wordmark.png")}
          style={styles.bootWordmark}
        />
        <ActivityIndicator color={colors.green} size="small" />
        <Text style={styles.bootText}>Preparing your workspace…</Text>
        <UpdateOverlay />
      </View>
    );
  }

  if (releaseDecision?.updateRequired) {
    return (
      <View style={styles.updateGate}>
        <Image accessibilityLabel="Harrington" resizeMode="contain" source={require("./assets/harrington-wordmark.png")} style={styles.updateWordmark} />
        <View style={styles.updateCard}>
          <Text style={styles.updateEyebrow}>COMPANY APP UPDATE</Text>
          <Text style={styles.updateTitle}>A required update is ready</Text>
          <Text style={styles.updateBody}>This device is using build {ENV.BUILD_NUMBER}. Harrington Field build {releaseDecision.policy.minimumBuild} or newer is required to continue securely.</Text>
          {updateOffer(releaseDecision) ? <AppUpdateCard required /> : releaseDecision.policy.androidApkUrl ? (
            <Pressable accessibilityRole="button" onPress={() => void Linking.openURL(releaseDecision.policy.androidApkUrl!)} style={styles.updateButton}>
              <Text style={styles.updateButtonText}>Update Harrington Field</Text>
            </Pressable>
          ) : <Text style={styles.updateHelp}>Please contact your administrator for the latest company-signed app update.</Text>}
          <Pressable accessibilityRole="button" onPress={() => void checkMobileReleasePolicy().then(setReleaseDecision)} style={styles.updateRetry}>
            <Text style={styles.updateRetryText}>Check again</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <CallProvider>
        <LocationOffGate>
          <AppNavigation />
        </LocationOffGate>
        <UpdateOverlay />
      </CallProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  boot: { alignItems: "center", backgroundColor: colors.paper, flex: 1, justifyContent: "center", paddingHorizontal: 32 },
  bootWordmark: { height: 54, marginBottom: 24, maxWidth: 292, tintColor: colors.deepGreen, width: "78%" },
  bootText: { color: colors.muted, fontFamily: fonts.medium, fontSize: 12, letterSpacing: 0.25, marginTop: 14 },
  updateGate: { alignItems: "center", backgroundColor: colors.deepGreen, flex: 1, justifyContent: "center", padding: 24 },
  updateWordmark: { height: 52, marginBottom: 26, tintColor: "#F4F1E9", width: 250 },
  updateCard: { backgroundColor: colors.paper, borderRadius: 24, maxWidth: 420, padding: 26, width: "100%" },
  updateEyebrow: { color: "#9B6B1C", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.4 },
  updateTitle: { color: colors.deepGreen, fontFamily: fonts.bold, fontSize: 22, lineHeight: 28, marginTop: 10 },
  updateBody: { color: colors.muted, fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, marginTop: 10 },
  updateButton: { alignItems: "center", backgroundColor: "#0E7A55", borderRadius: 14, marginTop: 22, padding: 15 },
  updateButtonText: { color: "#FFFFFF", fontFamily: fonts.bold, fontSize: 13 },
  updateHelp: { backgroundColor: "#F4E8CE", borderRadius: 12, color: "#684918", fontFamily: fonts.medium, fontSize: 12, lineHeight: 18, marginTop: 20, padding: 14 },
  updateRetry: { alignItems: "center", marginTop: 10, padding: 10 },
  updateRetryText: { color: colors.deepGreen, fontFamily: fonts.semibold, fontSize: 12 },
});
