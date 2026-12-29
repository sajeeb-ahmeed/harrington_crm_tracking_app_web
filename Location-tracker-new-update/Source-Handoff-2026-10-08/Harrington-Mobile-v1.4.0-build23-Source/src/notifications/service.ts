import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { AppState, Platform } from "react-native";
import { apiJson } from "../api/client";
import { DevicePreferences } from "../auth/session";
import { ANSWER_CALL_ACTION, DECLINE_CALL_ACTION, prepareCallAlerts } from "../calls/incomingAlert";
import { ENV } from "../config/env";

let configured = false;
export const INCOMING_CALL_CATEGORY = "incoming-call";
export const INCOMING_CALL_CHANNEL = "calls-v2";
/** Tells the server this phone rings by itself from a silent call message. */
const CALL_ALERTS_VERSION = 1;

export async function configureNotificationInfrastructure() {
  if (Platform.OS === "android") {
    await Promise.all([
      Notifications.setNotificationChannelAsync("operations", {
        name: "Harrington operations",
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 180, 120, 180],
        lightColor: "#0E5B43",
      }),
      Notifications.setNotificationChannelAsync(INCOMING_CALL_CHANNEL, {
        name: "Incoming Harrington calls",
        description: "Incoming one-to-one and group audio calls.",
        importance: Notifications.AndroidImportance.MAX,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        audioAttributes: {
          usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
          contentType: Notifications.AndroidAudioContentType.SONIFICATION,
        },
        enableVibrate: true,
        vibrationPattern: [0, 500, 250, 500, 250, 700],
        lightColor: "#D8B26A",
      }),
      prepareCallAlerts(),
    ]);
  }
  await Notifications.setNotificationCategoryAsync(INCOMING_CALL_CATEGORY, [
    { identifier: DECLINE_CALL_ACTION, buttonTitle: "Decline", options: { opensAppToForeground: false, isDestructive: true } },
    { identifier: ANSWER_CALL_ACTION, buttonTitle: "Answer", options: { opensAppToForeground: true } },
  ]);
}

export function configureNotificationPresentation() {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    // Asked while the app is open, where the call screen itself rings, and for
    // a moment after it left the screen, when the pop-up is needed.
    handleNotification: async (notification) => {
      const show = notification.request.content.data?.type !== "CHAT_CALL_INCOMING" || AppState.currentState !== "active";
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: show };
    },
  });
}

export async function notificationPermissionStatus() {
  const permission = await Notifications.getPermissionsAsync();
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

export async function requestNotificationPermission() {
  await configureNotificationInfrastructure();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) permission = await Notifications.requestPermissionsAsync();
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

export async function registerPushNotifications() {
  if (!Device.isDevice) throw new Error("Push alerts can be enabled on a physical company device.");
  const granted = await requestNotificationPermission();
  if (!granted) throw new Error("Alerts remain off. You can enable them later from this screen.");
  const projectId = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId;
  if (!projectId) throw new Error("This build is missing its Expo project identity.");
  const expoPushToken = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  const deviceId = await DevicePreferences.getDeviceId();
  await apiJson("/api/mobile/push", {
    method: "POST",
    body: JSON.stringify({
      action: "REGISTER",
      deviceId,
      expoPushToken,
      platform: Platform.OS,
      appVersion: ENV.APP_VERSION,
      buildNumber: ENV.BUILD_NUMBER,
      runtimeVersion: Updates.runtimeVersion ?? null,
      updateId: Updates.updateId ?? null,
      updateChannel: Updates.channel ?? null,
      embeddedBundle: Updates.isEmbeddedLaunch ?? null,
      callAlerts: Platform.OS === "android" ? CALL_ALERTS_VERSION : 0,
    }),
  });
  return true;
}

export async function unregisterPushNotifications() {
  const deviceId = await DevicePreferences.getDeviceId();
  await apiJson("/api/mobile/push", {
    method: "POST",
    body: JSON.stringify({ action: "UNREGISTER", deviceId }),
  });
}

export async function pushRegistrationStatus() {
  const deviceId = await DevicePreferences.getDeviceId();
  return apiJson<{ registered: boolean }>(`/api/mobile/push?deviceId=${encodeURIComponent(deviceId)}`);
}
