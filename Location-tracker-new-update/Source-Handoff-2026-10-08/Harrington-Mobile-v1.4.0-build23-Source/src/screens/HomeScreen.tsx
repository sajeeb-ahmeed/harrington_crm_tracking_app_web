import Feather from "@expo/vector-icons/Feather";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Image,
  ImageBackground,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, apiJson, userFacingError } from "../api/client";
import { DevicePreferences } from "../auth/session";
import { AppUpdateCard } from "../components/AppUpdateCard";
import { AuthenticatedImage } from "../components/AuthenticatedImage";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { NotificationAccessCard } from "../components/NotificationAccessCard";
import { SyncStatus } from "../components/SyncStatus";
import { TrackingReliabilityCard } from "../components/TrackingReliabilityCard";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { serverClockOffsetMs, serverNow } from "../api/clock";
import { syncPendingCheckout } from "../tracking/attendanceSync";
import { ensureLocationServicesOn, getCheckPoint, getTrackingPermissions, requestTrackingPermissions } from "../tracking/permissions";
import { getAttendanceState } from "../tracking/policy";
import { requestBatteryReliability } from "../tracking/nativeReliability";
import { Queue } from "../tracking/queue";
import { requestNotificationPermission } from "../notifications/service";
import { fonts } from "../theme/typography";
import {
  activateTrackingAfterCheckIn,
  reconcileTracking,
  reportPermissionState,
  resendStoredConsent,
  stopTrackingForPendingCheckout,
} from "../tracking/service";

const formatDuration = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3_600);
  const minutes = Math.floor((safe % 3_600) / 60);
  const remainder = safe % 60;
  return [hours, minutes, remainder].map((value) => String(value).padStart(2, "0")).join(":");
};

const timeLabel = (value: string | null) => value
  ? new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  : "";

const greetingLabel = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
};

// Messages produced by the app are already written for employees. The old
// mapper replaced anything containing "location" or "GPS" with a generic
// permission warning, so a simple "no GPS fix yet" looked like a permission
// problem and sent people to Settings for nothing.
const workSessionError = (message: string) => message;

type CheckInResponse = {
  attendance: { id: string; checkInTime: string };
  tracking: { id: string; intervalSeconds: number; minimumMovementMeters: number; status?: "ACTIVE" };
  resumed?: boolean;
  transferred?: boolean;
  switchedFromDevice?: boolean;
};

function validCheckInResponse(value: unknown): value is CheckInResponse {
  if (!value || typeof value !== "object") return false;
  const response = value as Partial<CheckInResponse>;
  return Boolean(
    response.attendance?.id
    && response.attendance.checkInTime
    && response.tracking?.id
    && typeof response.tracking.intervalSeconds === "number"
    && typeof response.tracking.minimumMovementMeters === "number",
  );
}

export function HomeScreen() {
  const state = useAppStore();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [actionBusy, setActionBusy] = useState(false);
  const [locationRefreshing, setLocationRefreshing] = useState(false);
  const [message, setMessage] = useState("");
  const [clock, setClock] = useState(Date.now());
  const locationRefreshActive = useRef(false);
  const attendanceActionActive = useRef(false);
  const wasPendingCheckout = useRef(state.pendingCheckout);

  useEffect(() => {
    // A previous "Check-in complete" banner must not linger after the session
    // has ended (for example after an automatic or offline checkout).
    if (!state.attendanceCheckedIn) setMessage((current) => /^Check-in complete|^Checked in on this phone|existing work session|continuing securely/.test(current) ? "" : current);
  }, [state.attendanceCheckedIn]);

  useEffect(() => {
    if (wasPendingCheckout.current && !state.pendingCheckout && !state.attendanceCheckedIn) {
      setMessage("Checkout complete. Your visit session is closed.");
    }
    wasPendingCheckout.current = state.pendingCheckout;
  }, [state.pendingCheckout, state.attendanceCheckedIn]);

  const refreshCurrentPlace = useCallback(async () => {
    if (!state.consented || locationRefreshActive.current) return;
    const snapshot = useAppStore.getState();
    // The background tracker already resolves and stores the checked-in work
    // area. Avoid starting a second high-accuracy GPS request whenever Home is
    // focused; that duplicated native work was a visible source of UI jank.
    if (snapshot.attendanceCheckedIn && (snapshot.currentPlace || snapshot.currentZone)) return;
    locationRefreshActive.current = true;
    setLocationRefreshing(true);
    try {
      const location = await getCheckPoint();
      const latestState = useAppStore.getState();
      state.set({
        currentPlace: location.placeLabel
          || latestState.currentZone
          || latestState.account?.location
          || "Work area confirmed",
      });
    } catch {
      // Keep the previous resolved place when GPS is temporarily unavailable.
      // Permission and service guidance remains available through the check-in flow.
    } finally {
      locationRefreshActive.current = false;
      setLocationRefreshing(false);
    }
  }, [state.consented, state.set]);

  useFocusEffect(useCallback(() => {
    void refreshCurrentPlace();
  }, [refreshCurrentPlace]));

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void reconcileTracking();
        void refreshCurrentPlace();
      }
    });
    return () => subscription.remove();
  }, [refreshCurrentPlace]);

  useEffect(() => {
    setClock(Date.now());
    if (!state.attendanceCheckedIn) return;
    const timer = setInterval(() => setClock(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [state.attendanceCheckedIn]);

  const workedSeconds = useMemo(() => {
    const generatedAt = state.workingSummaryGeneratedAt
      ? new Date(state.workingSummaryGeneratedAt).getTime()
      : clock;
    const liveSeconds = state.attendanceCheckedIn
      ? Math.max(0, Math.floor((clock + serverClockOffsetMs() - generatedAt) / 1_000))
      : 0;
    return state.todayWorkingSeconds + liveSeconds;
  }, [clock, state.attendanceCheckedIn, state.todayWorkingSeconds, state.workingSummaryGeneratedAt]);

  const attendanceAction = async () => {
    if (attendanceActionActive.current) return;
    attendanceActionActive.current = true;
    const checkingOut = state.attendanceCheckedIn;
    setActionBusy(true);
    setMessage("");
    try {
      if (!checkingOut && state.account?.id && Queue.getPendingCheckout(state.account.id)) {
        const result = await syncPendingCheckout();
        if (!result.synced) throw new Error("Your last checkout is still being sent. Connect to the internet and tap Check in again.");
      }
      if (!checkingOut) {
        // Only ordinary location access is needed (one system dialog). Precise
        // and "Allow all the time" are not required, and battery settings are
        // never shown here: each of those used to stop check-in on some phones.
        let permissions = await getTrackingPermissions().catch(() => ({ foreground: false, background: false, servicesEnabled: true }));
        if (!permissions.foreground) permissions = await requestTrackingPermissions();
        if (!permissions.foreground) {
          throw new Error("Allow location for Harrington Field to check in. Tap \"Fix location access\" below.");
        }
        if (!permissions.servicesEnabled) {
          // Android shows a one-tap "Turn on location" dialog.
          await ensureLocationServicesOn();
        }
      }

      const deviceId = await DevicePreferences.getDeviceId();
      const idempotencyKey = Crypto.randomUUID();
      let location = null;
      if (checkingOut) {
        try {
          location = await getCheckPoint();
        } catch {
          // Checkout remains durable even if Android cannot produce a final fix.
        }
      } else {
        const permissions = await getTrackingPermissions().catch(() => undefined);
        // Report permission state in parallel with the GPS fix so the server
        // has current device evidence; it is informational and never blocks.
        const [, point] = await Promise.all([
          reportPermissionState(permissions).catch(() => undefined),
          getCheckPoint().catch(() => null),
        ]);
        if (!point) {
          throw new Error("Could not get your location. Turn on Location (GPS), step near a window or outside, and tap Check in again.");
        }
        location = point;
      }
      if (checkingOut) {
        if (!state.account?.id) throw new Error("Sign in again before checking out.");
        // A missing session id (app restarted offline, state not yet loaded)
        // used to block checkout. Look it up; the server also accepts a
        // checkout without one and closes the open session.
        let attendanceSessionId = state.attendanceSessionId;
        if (!attendanceSessionId) {
          const current = await getAttendanceState().catch(() => null);
          attendanceSessionId = current?.today.activeSessionId ?? null;
          if (current && !current.today.checkedIn) {
            await stopTrackingForPendingCheckout();
            state.set({ attendanceCheckedIn: false, trackingSession: null, attendanceSessionId: null });
            setMessage("You are checked out. Location sharing is off.");
            return;
          }
        }
        if (!attendanceSessionId) throw new Error("Could not reach the server to check out. Connect to the internet and tap Check out again.");
        Queue.enqueueCheckout({
          id: idempotencyKey,
          employeeId: state.account.id,
          attendanceSessionId,
          trackingSessionId: state.trackingSession?.id ?? null,
          deviceId,
          location,
        });
        state.set({
          todayWorkingSeconds: workedSeconds,
          workingSummaryGeneratedAt: new Date(serverNow()).toISOString(),
        });
        await stopTrackingForPendingCheckout();
        setMessage("Checkout saved. Secure synchronization will continue automatically.");
        void syncPendingCheckout().then(async (result) => {
          if (!result.synced) {
            setMessage("You are checked out. The saved checkout will sync automatically when the connection is ready.");
            return;
          }
          setMessage("Checkout complete. Your visit session is closed.");
          await reconcileTracking();
        }).catch(() => {
          setMessage("Checkout recovery will retry automatically. Your saved checkout remains on this device until confirmed.");
        });
        return;
      }

      let checkInResult: CheckInResponse;
      const submitCheckIn = () => apiJson<unknown>("/api/attendance", {
        method: "POST",
        body: JSON.stringify({ action: "CHECK_IN", location, deviceId, idempotencyKey }),
      }, {
        // Check-in is idempotent. Mobile carrier routes can briefly fail while
        // Android changes radio/DNS state, so safely reuse the same key.
        retryTransient: true,
        timeoutMs: 20_000,
        retryDelaysMs: [0, 1_000, 2_500, 5_000],
      });
      try {
        let response: unknown;
        try {
          response = await submitCheckIn();
        } catch (error) {
          // 412 means the server has no consent for this phone (the consent
          // request was lost on a bad connection). Re-send it and retry once.
          if (!(error instanceof ApiError) || error.status !== 412) throw error;
          await resendStoredConsent().catch(() => false);
          await reportPermissionState().catch(() => undefined);
          response = await submitCheckIn();
        }
        if (!validCheckInResponse(response)) {
          throw new ApiError("The check-in response was incomplete.", 502, response);
        }
        checkInResult = response;
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) throw error;
        // The request may have committed before a mobile-network disconnect.
        // Confirm the authoritative session before offering another check-in.
        const attendance = await getAttendanceState().catch(() => null);
        if (
          !attendance?.today.checkedIn
          || !attendance.today.activeSessionId
          || !attendance.today.activeSince
          || !attendance.tracking
          || attendance.today.deviceId !== deviceId
        ) {
          throw error;
        }
        checkInResult = {
          attendance: {
            id: attendance.today.activeSessionId,
            checkInTime: attendance.today.activeSince,
          },
          tracking: attendance.tracking,
          resumed: true,
        };
      }
      state.set({
        currentPlace: location
          ? location.placeLabel || state.currentZone || state.account?.location || "Work area confirmed"
          : state.currentPlace,
        attendanceCheckedIn: true,
        attendanceSessionId: checkInResult.attendance.id,
        attendanceDeviceId: deviceId,
        checkedInAt: checkInResult.attendance.checkInTime,
        trackingSession: { ...checkInResult.tracking, status: "ACTIVE" },
        attendanceRecoveryRequired: false,
        pendingCheckout: false,
        trackingError: null,
      });
      setMessage(checkInResult.resumed
        ? "Your existing work session has been restored."
        : checkInResult.switchedFromDevice
          ? "Checked in on this phone. Your other phone was checked out automatically."
          : "Check-in complete. Your location is now being shared.");
      void activateTrackingAfterCheckIn({ ...checkInResult.tracking, status: "ACTIVE" })
        .then(() => reconcileTracking())
        .catch(() => reconcileTracking())
        // Asked after check-in so it can never hold one up. Without it Android
        // hides every reminder that Location is off.
        .finally(() => void requestNotificationPermission().catch(() => false));
      // The server has already committed the attendance session. Native
      // service reconciliation continues separately so UI responsiveness is
      // not tied to several follow-up API calls on a slow mobile network.
    } catch (error) {
      setMessage(workSessionError(userFacingError(error, "Attendance could not be updated. Please try again.", checkingOut ? undefined : "check-in")));
    } finally {
      attendanceActionActive.current = false;
      setActionBusy(false);
    }
  };

  const fixLocationAccess = async () => {
    try {
      // Ask in-app first (one tap on most phones); fall back to the app's
      // settings page when Android no longer shows the dialog.
      const permissions = await requestTrackingPermissions();
      if (!permissions.foreground) {
        await Linking.openSettings();
        return;
      }
      if (!permissions.servicesEnabled && !(await ensureLocationServicesOn())) {
        setMessage("Turn on Location from the quick settings panel, then come back to the app.");
        return;
      }
      await reportPermissionState(permissions).catch(() => undefined);
      state.set({ trackingError: null });
      await reconcileTracking();
    } catch {
      await Linking.openSettings().catch(() => undefined);
    }
  };

  const checkedIn = state.attendanceCheckedIn;
  const trackingActive = checkedIn && state.policyTracking;
  const accountName = state.account?.name ?? "team member";
  const firstName = accountName.trim().split(/\s+/)[0] || accountName;
  const initials = accountName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "HF";
  const currentPlace = state.currentPlace
    || state.currentZone
    || state.account?.location
    || (locationRefreshing ? "Updating work area…" : "Work area unavailable");
  const displayTrackingError = state.trackingError
    ? workSessionError(userFacingError(new Error(state.trackingError), "Saved updates will sync automatically when the connection is ready."))
    : null;
  const requiresAccessReview = Boolean(state.trackingError && /permission|location access|location services|Location \(GPS\)|Allow all the time|Precise location|stopped from the phone settings/i.test(state.trackingError));
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <View style={styles.shell}>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <ImageBackground
            imageStyle={styles.heroImage}
            resizeMode="cover"
            source={require("../../assets/emerald-brass-shower-hero-v2.webp")}
            style={styles.hero}
          >
            <View style={styles.heroShade} />
            <View style={styles.header}>
              <View style={styles.brandPlate}>
                <Image accessibilityLabel="Harrington" resizeMode="contain" source={require("../../assets/harrington-wordmark.png")} style={styles.wordmark} />
                <Text style={styles.brandEyebrow}>FIELD</Text>
              </View>
              <View style={styles.headerActions}>
                <Pressable accessibilityLabel="Open notifications" accessibilityRole="button" onPress={() => navigation.navigate("Notifications")} style={({ pressed }) => [styles.notificationButton, pressed && styles.pressed]}>
                  <Feather color="#D8B26A" name="bell" size={19} />
                </Pressable>
                <Pressable
                  accessibilityLabel="Open My profile"
                  accessibilityRole="button"
                  onPress={() => navigation.navigate("Profile")}
                  style={({ pressed }) => [styles.profileLink, pressed && styles.pressed]}
                >
                  <View style={styles.profileButton}>
                    <Text style={styles.profileInitials}>{initials}</Text>
                    {state.account?.photoKey ? <AuthenticatedImage accessibilityLabel={`${accountName} profile photo`} cacheKey={state.account.photoKey} path={`/api/photos?key=${encodeURIComponent(state.account.photoKey)}`} style={styles.profilePhoto} /> : null}
                  </View>
                  <Text style={styles.profileLabel}>My profile</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.heroCopy}>
              <Text style={styles.greeting}>{greetingLabel()}, {firstName}</Text>
              <View style={styles.goldRule} />
              <View style={styles.sessionStatus}>
                <View style={[styles.sessionDot, checkedIn && styles.sessionDotActive]} />
                <Text style={[styles.sessionStatusText, checkedIn && styles.sessionStatusTextActive]}>
                  {checkedIn ? "WORK SESSION ACTIVE" : state.attendanceRecoveryRequired ? "CHECKED IN ON ANOTHER PHONE" : "READY TO CHECK IN"}
                </Text>
              </View>

              <Text style={styles.workingLabel}>Today&apos;s working time</Text>
              <Text accessibilityLabel={`${formatDuration(workedSeconds)} worked today`} style={styles.workingValue}>{formatDuration(workedSeconds)}</Text>
              <View style={styles.activeSince}>
                <Feather color="#D8B26A" name="clock" size={15} />
                <Text style={styles.activeSinceText}>
                  {checkedIn && state.checkedInAt
                    ? `Active since ${timeLabel(state.checkedInAt)}`
                    : workedSeconds > 0
                      ? "Completed working time today"
                      : "No active working time today"}
                </Text>
              </View>

              <View style={styles.areaCard}>
                <View style={styles.areaCopy}>
                  <Text style={styles.areaLabel}>CURRENT WORK AREA</Text>
                  <Text numberOfLines={2} style={styles.areaName}>{currentPlace}</Text>
                  <View style={styles.areaRule}><View style={styles.areaRuleGlow} /></View>
                </View>
                <View style={styles.areaPin}>
                  <Feather color="#F4F1E9" name="briefcase" size={20} />
                </View>
              </View>
            </View>

            {/* The attendance button sits above every notice so a banner that
                appears or disappears can never move it under the finger. */}
            <Pressable
              accessibilityRole="button"
              disabled={actionBusy}
              onPress={() => void attendanceAction()}
              style={({ pressed }) => [styles.attendanceButton, pressed && styles.attendanceButtonPressed, actionBusy && styles.attendanceButtonDisabled]}
            >
              <View style={styles.attendanceIcon}>
                {actionBusy
                  ? <ActivityIndicator color="#073025" size="small" />
                  : <Feather color="#073025" name={checkedIn ? "log-out" : state.attendanceRecoveryRequired ? "refresh-cw" : "log-in"} size={23} />}
              </View>
              <Text style={styles.attendanceText}>{checkedIn ? "Check out" : state.attendanceRecoveryRequired ? "Check in here" : "Check in"}</Text>
            </Pressable>

            {displayTrackingError ? (
              <View style={requiresAccessReview ? styles.noticeError : styles.noticeOffline}>
                <View style={styles.noticeIcon}>
                  <Feather color={requiresAccessReview ? "#F2C9C4" : "#D8B26A"} name={requiresAccessReview ? "alert-triangle" : "wifi-off"} size={15} />
                </View>
                <View style={styles.noticeCopy}>
                  <Text style={requiresAccessReview ? styles.noticeErrorTitle : styles.noticeOfflineTitle}>{requiresAccessReview ? "Work-session access needs attention" : "Working offline"}</Text>
                  <Text style={requiresAccessReview ? styles.noticeErrorText : styles.noticeOfflineText}>{displayTrackingError}</Text>
                </View>
              </View>
            ) : null}
            {state.attendanceRecoveryRequired ? <View style={styles.notice}><Text style={styles.noticeText}>You are checked in on another phone. Check in here to continue on this phone — the other phone will be checked out automatically.</Text></View> : null}
            {message && message !== displayTrackingError ? <View style={styles.notice}><Text style={styles.noticeText}>{message}</Text></View> : null}
            <NotificationAccessCard />
            <SyncStatus compact />
            <AppUpdateCard />
            <TrackingReliabilityCard visible={checkedIn} />

            {requiresAccessReview ? (
              <Pressable accessibilityRole="button" onPress={() => void fixLocationAccess()} style={styles.accessButton}>
                <Text style={styles.accessButtonText}>Fix location access</Text>
                <Feather color="#D8B26A" name="external-link" size={16} />
              </Pressable>
            ) : null}


            <Pressable
              accessibilityHint="Opens today's field visit sessions"
              accessibilityLabel="Open field visits"
              accessibilityRole="button"
              onPress={() => navigation.replace("Visits")}
              style={({ pressed }) => [styles.visitCard, pressed && styles.visitCardPressed]}
            >
              <View style={styles.visitIcon}><Feather color="#D8B26A" name="calendar" size={23} /></View>
              <View style={styles.visitCopy}>
                <View style={styles.visitTitleRow}>
                  <Text style={styles.visitTitle}>Field visit</Text>
                  <View style={[styles.visitChip, trackingActive && styles.visitChipActive]}>
                    <Text style={[styles.visitChipText, trackingActive && styles.visitChipTextActive]}>{trackingActive ? "ACTIVE" : "INACTIVE"}</Text>
                  </View>
                </View>
                <Text style={styles.visitBody}>
                  {trackingActive
                    ? "Your field-visit session is active and closes automatically at checkout."
                    : state.pendingCheckout
                      ? "Your visit session is closed. The saved checkout will sync automatically."
                      : state.attendanceRecoveryRequired
                        ? "You are checked in on another phone. Tap Check in here to move it to this phone."
                      : checkedIn
                        ? "Your visit session needs attention. Review the notice above."
                        : "Your field-visit session starts at check-in and closes at checkout."}
                </Text>
              </View>
              <Feather color="#F4F1E9" name="chevron-right" size={24} />
            </Pressable>

            <Pressable accessibilityRole="button" onPress={() => navigation.navigate("Discover")} style={({ pressed }) => [styles.discoverCard, pressed && styles.pressed]}>
              <Image resizeMode="cover" source={require("../../assets/prestige-faucet-discover.webp")} style={styles.discoverImage} />
              <View style={styles.discoverCopy}>
                <Text style={styles.discoverTitle}>Discover Harrington</Text>
                <Text style={styles.discoverBody}>Explore our bathroom collections and experience centres.</Text>
              </View>
              <Feather color="#D8B26A" name="chevron-right" size={23} />
            </Pressable>
          </ImageBackground>
        </ScrollView>
        <FieldBottomNav current="Home" />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 },
  shell: { flex: 1 },
  content: { backgroundColor: "#07120F", flexGrow: 1 },
  hero: { minHeight: 810, overflow: "hidden", paddingBottom: 16 },
  heroImage: { opacity: 0.97 },
  heroShade: { backgroundColor: "rgba(0,17,13,0.34)", bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
  header: { alignItems: "flex-start", flexDirection: "row", justifyContent: "space-between" },
  headerActions: { alignItems: "center", flexDirection: "row", gap: 8, marginRight: 14, marginTop: 18 },
  notificationButton: { alignItems: "center", backgroundColor: "rgba(7,28,22,0.78)", borderColor: "rgba(216,178,106,0.28)", borderRadius: 18, borderWidth: 1, height: 38, justifyContent: "center", width: 38 },
  brandPlate: { paddingLeft: 24, paddingTop: 24 },
  wordmark: { height: 34, tintColor: "#F4F1E9", width: 194 },
  brandEyebrow: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 2.7, marginLeft: 2, marginTop: 4 },
  profileLink: { alignItems: "center", flexDirection: "row", gap: 8 },
  profileButton: { alignItems: "center", backgroundColor: "#0E5B43", borderColor: "#D8B26A", borderRadius: 24, borderWidth: 1.5, height: 48, justifyContent: "center", overflow: "hidden", width: 48 },
  profileLabel: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  profileInitials: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 15 },
  profilePhoto: { bottom: 0, height: "100%", left: 0, position: "absolute", right: 0, top: 0, width: "100%" },
  pressed: { opacity: 0.68 },
  heroCopy: { paddingHorizontal: 28, paddingTop: 38 },
  greeting: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 27, lineHeight: 34, maxWidth: 310 },
  goldRule: { backgroundColor: "#D8B26A", height: 2, marginTop: 14, width: 34 },
  sessionStatus: { alignItems: "center", flexDirection: "row", gap: 9, marginTop: 18 },
  sessionDot: { backgroundColor: "#71807A", borderRadius: 5, height: 8, width: 8 },
  sessionDotActive: { backgroundColor: "#53A97C" },
  sessionStatusText: { color: "#91A09A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.35 },
  sessionStatusTextActive: { color: "#78BE98" },
  workingLabel: { color: "#AEB9B4", fontFamily: fonts.medium, fontSize: 13, marginTop: 20 },
  workingValue: { color: "#F4F1E9", fontFamily: fonts.medium, fontSize: 50, fontVariant: ["tabular-nums"], letterSpacing: -1.7, marginTop: 4 },
  activeSince: { alignItems: "center", flexDirection: "row", gap: 9, marginTop: 6 },
  activeSinceText: { color: "#C0C9C5", fontFamily: fonts.regular, fontSize: 12 },
  areaCard: { alignItems: "center", backgroundColor: "rgba(5,45,34,0.78)", borderColor: "rgba(220,189,128,0.22)", borderRadius: 18, borderWidth: 1, flexDirection: "row", gap: 13, marginTop: 18, minHeight: 92, padding: 15 },
  areaCopy: { flex: 1 },
  areaLabel: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.45 },
  areaName: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 20, marginTop: 7 },
  areaRule: { backgroundColor: "rgba(244,241,233,0.22)", height: 1, marginTop: 15, overflow: "visible", width: "100%" },
  areaRuleGlow: { backgroundColor: "#D8B26A", borderRadius: 4, height: 3, position: "absolute", right: "19%", shadowColor: "#FFD581", shadowOpacity: 0.9, shadowRadius: 6, top: -1, width: 8 },
  areaPin: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.06)", borderColor: "rgba(255,255,255,0.11)", borderRadius: 23, borderWidth: 1, height: 46, justifyContent: "center", width: 46 },
  attendanceButton: { alignItems: "center", backgroundColor: "#D8B26A", borderColor: "rgba(255,235,190,0.64)", borderRadius: 18, borderWidth: 1, flexDirection: "row", marginHorizontal: 24, marginTop: 14, minHeight: 58, padding: 7, shadowColor: "#D8B26A", shadowOffset: { height: 0, width: 0 }, shadowOpacity: 0.2, shadowRadius: 8, elevation: 3 },
  attendanceButtonPressed: { backgroundColor: "#E5C17B", transform: [{ scale: 0.99 }] },
  attendanceButtonDisabled: { opacity: 0.55 },
  attendanceIcon: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.12)", borderRadius: 23, height: 46, justifyContent: "center", width: 46 },
  attendanceText: { color: "#073025", flex: 1, fontFamily: fonts.bold, fontSize: 14, textAlign: "center", transform: [{ translateX: -23 }] },
  notice: { backgroundColor: "#103C2D", borderColor: "rgba(159,213,185,0.25)", borderRadius: 14, borderWidth: 1, marginHorizontal: 20, marginTop: 16, padding: 14 },
  noticeText: { color: "#CDE4D8", fontFamily: fonts.medium, fontSize: 12, lineHeight: 19 },
  noticeOffline: { alignItems: "flex-start", backgroundColor: "rgba(32,42,36,0.94)", borderColor: "rgba(216,178,106,0.24)", borderRadius: 14, borderWidth: 1, flexDirection: "row", gap: 11, marginHorizontal: 24, marginTop: 14, padding: 13 },
  noticeOfflineTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  noticeOfflineText: { color: "#AEB9B4", fontFamily: fonts.regular, fontSize: 11, lineHeight: 17, marginTop: 3 },
  noticeError: { alignItems: "flex-start", backgroundColor: "#301A18", borderColor: "rgba(181,70,60,0.45)", borderRadius: 14, borderWidth: 1, flexDirection: "row", gap: 11, marginHorizontal: 24, marginTop: 14, padding: 13 },
  noticeErrorTitle: { color: "#F7DEDA", fontFamily: fonts.semibold, fontSize: 12 },
  noticeErrorText: { color: "#E7B9B3", fontFamily: fonts.regular, fontSize: 11, lineHeight: 17, marginTop: 3 },
  noticeIcon: { alignItems: "center", height: 22, justifyContent: "center", width: 22 },
  noticeCopy: { flex: 1 },
  visitCard: { alignItems: "center", backgroundColor: "rgba(5,45,34,0.82)", borderColor: "rgba(216,178,106,0.18)", borderRadius: 18, borderWidth: 1, flexDirection: "row", gap: 13, marginHorizontal: 24, marginTop: 14, padding: 15 },
  visitCardPressed: { backgroundColor: "rgba(8,57,43,0.92)", borderColor: "rgba(216,178,106,0.38)", transform: [{ scale: 0.99 }] },
  visitIcon: { alignItems: "center", borderColor: "rgba(216,178,106,0.28)", borderRadius: 30, borderWidth: 1, height: 58, justifyContent: "center", width: 58 },
  visitCopy: { flex: 1 },
  visitTitleRow: { alignItems: "center", flexDirection: "row", gap: 9 },
  visitTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 17 },
  visitChip: { backgroundColor: "#17231F", borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5 },
  visitChipActive: { backgroundColor: "#134B37" },
  visitChipText: { color: "#7E8D87", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.6 },
  visitChipTextActive: { color: "#B9DDC9" },
  visitBody: { color: "#A1ADA8", fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, marginTop: 8 },
  accessButton: { alignItems: "center", backgroundColor: "rgba(7,22,17,0.84)", borderColor: "rgba(216,178,106,0.35)", borderRadius: 13, borderWidth: 1, flexDirection: "row", justifyContent: "space-between", marginHorizontal: 24, marginTop: 14, padding: 14 },
  accessButtonText: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 11 },
  discoverCard: { alignItems: "center", backgroundColor: "rgba(5,45,34,0.84)", borderColor: "rgba(216,178,106,0.18)", borderRadius: 18, borderWidth: 1, flexDirection: "row", gap: 14, marginHorizontal: 24, marginTop: 12, overflow: "hidden", padding: 10 },
  discoverImage: { borderRadius: 15, height: 82, width: 104 },
  discoverCopy: { flex: 1 },
  discoverTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 17 },
  discoverBody: { color: "#9BA7A2", fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, marginTop: 5 },
});
