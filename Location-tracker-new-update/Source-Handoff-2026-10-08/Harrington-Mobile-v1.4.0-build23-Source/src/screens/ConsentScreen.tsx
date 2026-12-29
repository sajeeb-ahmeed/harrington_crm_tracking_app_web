import { useState } from "react";
import { Modal, Platform, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { apiJson } from "../api/client";
import { logout } from "../api/auth";
import { DevicePreferences, LOCATION_CONSENT_VERSION, type ConsentRecord } from "../auth/session";
import { Notice, Page, PrimaryButton, Row, TextButton } from "../components/ui";
import { useAppStore } from "../state/store";
import { requestTrackingPermissions } from "../tracking/permissions";
import { Queue } from "../tracking/queue";
import { ENV } from "../config/env";
import { makeStyles } from "../theme";
import { fonts } from "../theme/typography";
import { requestNotificationPermission } from "../notifications/service";
import { requestBatteryReliability } from "../tracking/nativeReliability";

export const CONSENT_COPY =
  "I agree that Harrington Field may collect precise foreground and background work location while I am checked in and the company work-session policy is active. Location access and Android Location services are needed for checking in and recording a work session. Authorized company roles may view my current position and work-session route for attendance, field-visit coordination, employee safety, and company-device protection. Check-out stops work-session collection. If mandatory location access is denied, disabled, or later revoked, the app pauses work-session recording until access is restored and records an operational alert for authorized administrators; an offline alert is delivered when authenticated connectivity is available again. Location history is retained under the company retention policy and transmitted securely to the Harrington CRM. Android will show the required ongoing work-session notification. The microphone is used only when I record a voice message or start or accept an audio call. Android phone-account integration is used only to display, answer, and end Harrington work calls, including while the app is backgrounded or the screen is locked. Notification permission is used for messages, calls, and operational alerts. Photos are accessed only when I select a profile photo or attachment through the Android system picker.";

const disclosureItems: Array<[string, string]> = [
  ["Location", "Precise foreground and background access supports checked-in work sessions, current work area, routes, attendance context, field safety, and company-device protection."],
  ["Active time", "Work-session collection starts at check-in, follows the company policy, and stops at check-out. Android keeps a visible foreground-service notification while it runs."],
  ["Visibility", "Only authenticated company roles with the required permission and employee scope may view current or historical work-session information."],
  ["Microphone", "Used only after you record a voice message or start or accept an audio call. Incoming ringing alone does not open the microphone."],
  ["Phone integration", "Android may ask you to enable the Harrington calling account so incoming work calls can ring and appear on the lock screen. The app does not access personal call history or place carrier calls."],
  ["Notifications", "Used for new messages, incoming calls, delivery updates, and operational alerts."],
  ["Photos and files", "The Android system picker gives the app only the photo or file you choose; broad storage access is not requested."],
  ["Storage", "Offline work-session events wait in private app storage and upload over an encrypted connection when service returns."],
  ["Background reliability", "Android battery optimization must allow Harrington Field to keep the visible checked-in service active. The app opens the supported Android setting for your approval and never bypasses the operating system."],
  ["Retention", "Work-location and audit information is retained for the period configured in the company privacy and work policy."],
  ["Required access", "You remain in control of Android permissions. If precise/background location is denied or Location services are disabled, Harrington Field pauses work-session recording, shows how to restore access, and authorized administrators receive an operational alert when connectivity is available."],
];

export function ConsentScreen() {
  const set = useAppStore((state) => state.set);
  const resetAuth = useAppStore((state) => state.resetAuth);
  const account = useAppStore((state) => state.account);
  const [accepting, setAccepting] = useState(false);
  const [warning, setWarning] = useState("");
  const [reading, setReading] = useState(false);
  const styles = useStyles();

  const accept = async () => {
    if (!account?.id) {
      setWarning("Sign in again before recording consent.");
      return;
    }
    setAccepting(true);
    setWarning("");
    const record: ConsentRecord = {
      version: LOCATION_CONSENT_VERSION,
      accountId: account.id,
      acceptedAt: new Date().toISOString(),
      copy: CONSENT_COPY,
    };
    try {
      const deviceId = await DevicePreferences.getDeviceId();
      // The server records consent before the operating-system prompt. Permission
      // state is then updated immediately after the prompt completes.
      await apiJson("/api/tracking/consent", {
        method: "POST",
        body: JSON.stringify({
          action: "CONSENT",
          deviceId,
          platform: Platform.OS === "android" || Platform.OS === "ios" ? Platform.OS : "unknown",
          appVersion: ENV.APP_VERSION,
          buildNumber: ENV.BUILD_NUMBER,
          foregroundPermission: false,
          backgroundPermission: false,
          locationServicesEnabled: false,
          policyVersion: record.version,
        }),
      }, { retryTransient: true, timeoutMs: 20_000, retryDelaysMs: [0, 1_500, 4_000] });
      const permissions = await requestTrackingPermissions();
      const notificationsGranted = await requestNotificationPermission().catch(() => false);
      const batteryReliabilityReady = permissions.foreground
        ? await requestBatteryReliability().catch(() => false)
        : false;
      // The consent itself is already stored on the server. A slow network
      // while reporting the permission result must not discard the agreement;
      // the tracking monitor reports the current state again automatically.
      await apiJson("/api/tracking/consent", {
        method: "POST",
        body: JSON.stringify({
          action: "PERMISSION_STATUS",
          deviceId,
          platform: Platform.OS === "android" || Platform.OS === "ios" ? Platform.OS : "unknown",
          appVersion: ENV.APP_VERSION,
          buildNumber: ENV.BUILD_NUMBER,
          foregroundPermission: permissions.foreground,
          backgroundPermission: permissions.background,
          locationServicesEnabled: permissions.servicesEnabled,
          policyVersion: record.version,
        }),
      }, { retryTransient: true, timeoutMs: 15_000 }).catch(() => undefined);
      await DevicePreferences.setConsent(record);
      await DevicePreferences.setPermissionDecision({
        accountId: record.accountId,
        recordedAt: new Date().toISOString(),
        foregroundPermission: permissions.foreground,
        backgroundPermission: permissions.background,
        locationServicesEnabled: permissions.servicesEnabled,
        source: "FIRST_USE",
      });
      Queue.logCompliance("LOCATION_CONSENT_ACCEPTED", {
        version: record.version,
        accountId: record.accountId,
        acceptedAt: record.acceptedAt,
        foregroundPermission: permissions.foreground,
        backgroundPermission: permissions.background,
        locationServicesEnabled: permissions.servicesEnabled,
        microphonePermission: "DEFERRED_UNTIL_VOICE_USE",
        notificationsPermission: notificationsGranted,
        nativeCallingSetup: "DEFERRED_TO_AUTHENTICATED_APP",
        batteryReliabilityReady,
      });
      if (!permissions.foreground || !permissions.servicesEnabled) {
        // Previously the employee was signed out here, so a single "Deny" or an
        // OEM settings screen that returned too early made sign-up impossible.
        // Keep the session; Home shows exactly what is missing with a direct
        // settings shortcut, and check-in requests the access again.
        Queue.logCompliance("MANDATORY_LOCATION_ACCESS_DENIED", {
          accountId: record.accountId,
          recordedAt: new Date().toISOString(),
          foregroundPermission: permissions.foreground,
          backgroundPermission: permissions.background,
          locationServicesEnabled: permissions.servicesEnabled,
        });
      }
      set({ consented: true });
    } catch (error) {
      setWarning(
        error instanceof Error
          ? error.message
          : "Consent could not be saved on this device.",
      );
    } finally {
      setAccepting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text accessibilityRole="header" style={styles.title}>Before you start</Text>
        <Text style={styles.subtitle}>Harrington Field needs three things from this phone.</Text>
        <Row detail="Recorded from check-in to check-out, even when the app is closed or not in use. Your managers can see it." icon="map-pin" title="Location" />
        <Row detail="Messages, calls, and a warning when Location turns off." icon="bell" title="Notifications" />
        <Row detail="Used only for voice messages and calls." icon="mic" title="Microphone" />
        <View style={styles.policy}><TextButton label="Read the full location policy" onPress={() => setReading(true)} /></View>
        <View style={styles.space} />
        {warning ? <Notice tone="error">{warning}</Notice> : null}
        <Text style={styles.footnote}>By agreeing you accept the full location policy.</Text>
        <PrimaryButton label="Agree and continue" loading={accepting} onPress={() => void accept()} />
        <PrimaryButton
          disabled={accepting}
          label="Sign out without accepting"
          onPress={() => {
            resetAuth();
            void logout().catch(() => undefined);
          }}
          tone="bare"
        />
      </ScrollView>
      <Modal animationType="slide" navigationBarTranslucent onRequestClose={() => setReading(false)} statusBarTranslucent visible={reading}>
        <Page onBack={() => setReading(false)} title="Location policy">
          {disclosureItems.map(([label, detail]) => (
            <View key={label} style={styles.item}>
              <Text style={styles.itemTitle}>{label}</Text>
              <Text style={styles.itemText}>{detail}</Text>
            </View>
          ))}
          <Text style={[styles.itemTitle, styles.agreement]}>What you agree to</Text>
          <Text style={styles.itemText}>{CONSENT_COPY}</Text>
        </Page>
      </Modal>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  content: { flexGrow: 1, paddingBottom: 18, paddingHorizontal: 20, paddingTop: 40 },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4 },
  subtitle: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, marginBottom: 14, marginTop: 8 },
  policy: { alignItems: "flex-start", marginTop: 10 },
  space: { flex: 1, minHeight: 24 },
  footnote: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 20, marginBottom: 12, marginTop: 12, textAlign: "center" },
  item: { borderBottomColor: c.line, borderBottomWidth: 1, paddingVertical: 14 },
  itemTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21 },
  itemText: { color: c.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 22, marginTop: 3 },
  agreement: { marginTop: 22 },
}));
