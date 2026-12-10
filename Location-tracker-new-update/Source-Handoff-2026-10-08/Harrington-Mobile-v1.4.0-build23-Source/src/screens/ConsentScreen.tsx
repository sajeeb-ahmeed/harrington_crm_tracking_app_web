import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { apiJson } from "../api/client";
import { logout } from "../api/auth";
import { DevicePreferences, LOCATION_CONSENT_VERSION, type ConsentRecord } from "../auth/session";
import {
  BrandHeader,
  Card,
  Notice,
  PrimaryButton,
  Screen,
  colors,
  sharedStyles,
} from "../components/ui";
import { useAppStore } from "../state/store";
import { requestTrackingPermissions } from "../tracking/permissions";
import { Queue } from "../tracking/queue";
import { ENV } from "../config/env";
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
    <Screen>
      <BrandHeader eyebrow="WORK POLICY & PERMISSIONS" />
      <View>
        <Text style={sharedStyles.title}>Review before continuing</Text>
        <Text style={sharedStyles.subtitle}>
          Check-in access is requested after you agree. Microphone access is requested later, only when you use voice or calling.
        </Text>
      </View>
      <Card title="Work-location disclosure">
        {disclosureItems.map(([label, detail]) => (
          <View key={label} style={styles.disclosureRow}>
            <View style={styles.numberDot}>
              <Text style={styles.numberDotText}>{label.slice(0, 1)}</Text>
            </View>
            <View style={styles.disclosureCopy}>
              <Text style={styles.disclosureLabel}>{label}</Text>
              <Text style={styles.disclosureText}>{detail}</Text>
            </View>
          </View>
        ))}
      </Card>
      <Notice tone="warning">{CONSENT_COPY}</Notice>
      {warning ? <Notice tone="error">{warning}</Notice> : null}
      <PrimaryButton
        label="Agree and set up work access"
        loading={accepting}
        onPress={() => void accept()}
      />
      <PrimaryButton
        label="Sign out without accepting"
        disabled={accepting}
        tone="secondary"
        onPress={() => {
          resetAuth();
          void logout().catch(() => undefined);
        }}
      />
      <Text style={styles.footnote}>
        Signing out leaves device permissions unrequested.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  disclosureRow: { flexDirection: "row", gap: 12, paddingVertical: 10 },
  numberDot: { alignItems: "center", backgroundColor: colors.paleBlue, borderRadius: 18, height: 36, justifyContent: "center", width: 36 },
  numberDotText: { color: colors.blue, fontFamily: fonts.extraBold, fontSize: 13 },
  disclosureCopy: { flex: 1 },
  disclosureLabel: { color: colors.navy, fontFamily: fonts.bold, fontSize: 13 },
  disclosureText: { color: colors.muted, fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, marginTop: 2 },
  footnote: { color: colors.muted, fontFamily: fonts.regular, fontSize: 11, lineHeight: 18, textAlign: "center" },
});
