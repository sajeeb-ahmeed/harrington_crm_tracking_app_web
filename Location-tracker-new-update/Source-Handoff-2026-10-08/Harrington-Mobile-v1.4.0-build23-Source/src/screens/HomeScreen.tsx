import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, Pressable, ScrollView, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, apiJson, userFacingError } from "../api/client";
import { DevicePreferences } from "../auth/session";
import { AppUpdateCard } from "../components/AppUpdateCard";
import { Avatar } from "../chat/components/Avatar";
import { Dial } from "../components/Dial";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { NotificationAccessCard } from "../components/NotificationAccessCard";
import { SyncStatus } from "../components/SyncStatus";
import { TrackingReliabilityCard } from "../components/TrackingReliabilityCard";
import { Notice, PrimaryButton, Row, Wordmark } from "../components/ui";
import { useWorkday } from "../components/useWorkday";
import { dateOf, hoursAndMinutes, timeOf } from "../components/workday";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { serverNow } from "../api/clock";
import { syncPendingCheckout } from "../tracking/attendanceSync";
import { ensureLocationServicesOn, getCheckPoint, getTrackingPermissions, requestTrackingPermissions } from "../tracking/permissions";
import { getAttendanceState } from "../tracking/policy";
import { Queue } from "../tracking/queue";
import { requestNotificationPermission } from "../notifications/service";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";
import {
  activateTrackingAfterCheckIn,
  reconcileTracking,
  reportPermissionState,
  resendStoredConsent,
  stopTrackingForPendingCheckout,
} from "../tracking/service";

const GOOD_NEWS_MS = 8_000;

const greetingLabel = (now: number) => {
  const hour = new Date(now).getHours();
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
  const [failed, setFailed] = useState(false);
  const [locationNote, setLocationNote] = useState("");
  const { now, workedSeconds, sessions, worked, quarter } = useWorkday();
  const c = useTheme();
  const styles = useStyles();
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
      setMessage("You are checked out.");
    }
    wasPendingCheckout.current = state.pendingCheckout;
  }, [state.pendingCheckout, state.attendanceCheckedIn]);

  // Good news is read once; what needs attention stays.
  useEffect(() => {
    if (!message || failed) return;
    const timer = setTimeout(() => setMessage(""), GOOD_NEWS_MS);
    return () => clearTimeout(timer);
  }, [failed, message]);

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

  // Said before check-in, so nobody finds out only after tapping the button.
  const lookAtLocation = useCallback(async () => {
    const permissions = await getTrackingPermissions().catch(() => null);
    setLocationNote(!permissions ? "" : !permissions.servicesEnabled ? "Location is off" : permissions.foreground ? "Location is on" : "Location is not allowed yet");
  }, []);
  useFocusEffect(useCallback(() => {
    void lookAtLocation();
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") void lookAtLocation(); });
    return () => subscription.remove();
  }, [lookAtLocation]));

  const attendanceAction = async () => {
    if (attendanceActionActive.current) return;
    attendanceActionActive.current = true;
    const checkingOut = state.attendanceCheckedIn;
    setActionBusy(true);
    setMessage("");
    setFailed(false);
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
        setMessage("You are checked out. Sending it to the office…");
        void syncPendingCheckout().then(async (result) => {
          if (!result.synced) {
            setMessage("You are checked out. It is sent when the internet is back.");
            return;
          }
          setMessage("You are checked out.");
          await reconcileTracking();
        }).catch(() => {
          setMessage("You are checked out. It is saved on this phone and sent again by itself.");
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
      setFailed(true);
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
  const accountName = state.account?.name ?? "team member";
  const firstName = accountName.trim().split(/\s+/)[0] || accountName;
  const currentPlace = state.currentPlace
    || state.currentZone
    || state.account?.location
    || (locationRefreshing ? "Finding your work area…" : "Work area not known yet");
  const displayTrackingError = state.trackingError
    ? workSessionError(userFacingError(new Error(state.trackingError), "Saved updates will sync automatically when the connection is ready."))
    : null;
  const requiresAccessReview = Boolean(state.trackingError && /permission|location access|location services|Location \(GPS\)|Allow all the time|Precise location|stopped from the phone settings/i.test(state.trackingError));
  const [hours, minutes] = hoursAndMinutes(workedSeconds).split(":");
  const visits = sessions.length ? `${sessions.length} today` : "None yet";
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <View style={styles.header}>
        <Wordmark />
        <View style={styles.headerActions}>
          <Pressable accessibilityLabel="Open notifications" accessibilityRole="button" hitSlop={10} onPress={() => navigation.navigate("Notifications")} style={({ pressed }) => pressed && styles.pressed}><Feather color={c.text} name="bell" size={22} /></Pressable>
          <Pressable accessibilityLabel="Open My profile" accessibilityRole="button" hitSlop={6} onPress={() => navigation.navigate("Profile")} style={({ pressed }) => pressed && styles.pressed}><Avatar name={accountName} photoKey={state.account?.photoKey} size={36} /></Pressable>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.greeting}>{greetingLabel(now)}, {firstName}</Text>
        <Text style={styles.date}>{dateOf(now)}</Text>

        <View style={styles.dial}>
          <Dial hours label={`${Number(hours)} hours ${Number(minutes)} minutes worked today`} now={quarter} size={276} worked={worked}>
            <Text allowFontScaling={false} style={styles.worked}>{hours}:{minutes}</Text>
            <Text allowFontScaling={false} style={styles.workedLabel}>hours today</Text>
          </Dial>
        </View>

        {/* The attendance button sits above every notice so a banner that
            appears or disappears can never move it under the finger. */}
        <PrimaryButton label={checkedIn ? "Check out" : state.attendanceRecoveryRequired ? "Check in here" : "Check in"} loading={actionBusy} onPress={() => void attendanceAction()} tone={checkedIn ? "secondary" : "primary"} />

        <View style={styles.notices}>
          {displayTrackingError ? (
            <Notice actions={requiresAccessReview ? [{ label: "Fix location access", onPress: () => void fixLocationAccess() }] : undefined} icon={requiresAccessReview ? "alert-triangle" : "wifi-off"} title={requiresAccessReview ? "Location needs your attention" : "Working offline"} tone={requiresAccessReview ? "error" : "info"}>{displayTrackingError}</Notice>
          ) : null}
          {state.attendanceRecoveryRequired ? <Notice icon="smartphone">You are checked in on another phone. Check in here to continue on this phone. The other phone is checked out automatically.</Notice> : null}
          {message && message !== displayTrackingError ? <Notice tone={failed ? "error" : "success"}>{message}</Notice> : null}
          <NotificationAccessCard />
          <SyncStatus />
          <AppUpdateCard />
          <TrackingReliabilityCard visible={checkedIn} />
        </View>

        <Row
          detail={checkedIn && state.checkedInAt ? `Checked in since ${timeOf(state.checkedInAt)}` : state.pendingCheckout ? "Checked out. It is sent when the internet is back." : locationNote}
          icon="map-pin"
          title={currentPlace}
        />
        <Row accessibilityHint="Opens today's work sessions" accessibilityLabel="Open field visits" icon="calendar" last onPress={() => navigation.replace("Visits")} title="Visits" value={visits} />
      </ScrollView>
      <FieldBottomNav current="Home" />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  header: { alignItems: "center", flexDirection: "row", height: 60, justifyContent: "space-between", paddingHorizontal: 20 },
  headerActions: { alignItems: "center", flexDirection: "row", gap: 16 },
  pressed: { opacity: 0.6 },
  content: { flexGrow: 1, paddingBottom: 20, paddingHorizontal: 20 },
  greeting: { color: c.text, fontFamily: fonts.semibold, fontSize: 24, letterSpacing: -0.3, marginTop: 4 },
  date: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  dial: { paddingVertical: 23 },
  worked: { color: c.text, fontFamily: fonts.semibold, fontSize: 43, fontVariant: ["tabular-nums"], letterSpacing: -0.9, lineHeight: 50 },
  workedLabel: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 19 },
  notices: { gap: 10, marginBottom: 4, marginTop: 10 },
}));
