import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
import { apiJson } from "../api/client";
import { DevicePreferences } from "../auth/session";
import { ENV } from "../config/env";

let configured = false;
export const INCOMING_CALL_CATEGORY = "incoming-call";
export const INCOMING_CALL_CHANNEL = "calls-v2";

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
    ]);
  }
  await Notifications.setNotificationCategoryAsync(INCOMING_CALL_CATEGORY, [
    {
      identifier: "OPEN_CALL",
      buttonTitle: "Open call",
      options: { opensAppToForeground: true },
    },
  ]);
}

export function configureNotificationPresentation() {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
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
    }),
  });
  return true;
}

export function isIncomingCallNotification(response: Notifications.NotificationResponse) {
  return response.notification.request.content.data?.type === "CHAT_CALL_INCOMING";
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
