import { useEffect, useState } from "react";
import { useFonts } from "expo-font";
import { ActivityIndicator, AppState, Linking, ScrollView, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { refresh } from "./src/api/auth";
import { DevicePreferences, Session } from "./src/auth/session";
import { PrimaryButton, Wordmark } from "./src/components/ui";
import { ENV } from "./src/config/env";
import { CallProvider } from "./src/calls/CallProvider";
import { registerIncomingCallBackgroundTask } from "./src/calls/backgroundIncomingCall";
import { AppNavigation } from "./src/navigation";
import { useAppStore } from "./src/state/store";
import { makeStyles, ThemeKeeper, useTheme } from "./src/theme";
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
  const c = useTheme();
  const styles = useStyles();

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
        <ThemeKeeper />
        <Wordmark height={38} />
        <ActivityIndicator color={c.ink} size="small" style={styles.bootSpinner} />
        <Text style={styles.bootText}>Preparing your workspace…</Text>
        <UpdateOverlay />
      </View>
    );
  }

  if (releaseDecision?.updateRequired) {
    return (
      <ScrollView contentContainerStyle={styles.updateGate} style={styles.updatePage}>
        <ThemeKeeper />
        <Wordmark height={30} />
        <Text style={styles.updateTitle}>Update the app to continue</Text>
        <Text style={styles.updateBody}>This phone has build {ENV.BUILD_NUMBER}. Harrington Field build {releaseDecision.policy.minimumBuild} or newer is needed to work.</Text>
        {updateOffer(releaseDecision) ? <AppUpdateCard required /> : releaseDecision.policy.androidApkUrl
          ? <PrimaryButton label="Update Harrington Field" onPress={() => void Linking.openURL(releaseDecision.policy.androidApkUrl!)} />
          : <Text style={styles.updateBody}>Ask your office for the newest Harrington Field app.</Text>}
        <PrimaryButton label="Check again" onPress={() => void checkMobileReleasePolicy().then(setReleaseDecision)} tone="bare" />
      </ScrollView>
    );
  }

  return (
    <SafeAreaProvider>
      <ThemeKeeper />
      <CallProvider>
        <LocationOffGate>
          <AppNavigation />
        </LocationOffGate>
        <UpdateOverlay />
      </CallProvider>
    </SafeAreaProvider>
  );
}

const useStyles = makeStyles((c) => ({
  boot: { alignItems: "center", backgroundColor: c.bg, flex: 1, justifyContent: "center", paddingHorizontal: 32 },
  bootSpinner: { marginTop: 28 },
  // As wide as the screen: Android measures these words before their font is ready.
  bootText: { alignSelf: "stretch", color: c.muted, fontFamily: fonts.regular, fontSize: 14, marginTop: 14, textAlign: "center" },
  updatePage: { backgroundColor: c.bg },
  updateGate: { flexGrow: 1, gap: 14, justifyContent: "center", padding: 24 },
  updateTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 26, marginTop: 34 },
  updateBody: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 23 },
}));
