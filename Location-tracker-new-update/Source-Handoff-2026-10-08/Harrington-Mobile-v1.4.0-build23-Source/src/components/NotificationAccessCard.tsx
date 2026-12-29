import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { registerPushNotifications, requestNotificationPermission } from "../notifications/service";
import { getAlertStatus, openNotificationSettings } from "../tracking/nativeReliability";
import { Notice } from "./ui";

/**
 * With notifications blocked Android drops every alert without an error, so an
 * employee never learned that Location was off. Say so, with a one-tap fix.
 */
export function NotificationAccessCard() {
  const [blocked, setBlocked] = useState(false);
  const refresh = useCallback(() => { void getAlertStatus().then((status) => setBlocked(status?.notificationsEnabled === false)); }, []);

  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") refresh(); });
    return () => subscription.remove();
  }, [refresh]);

  if (!blocked) return null;
  const fix = async () => {
    // Android shows its own dialog at most twice; after that only Settings works.
    const granted = await requestNotificationPermission().catch(() => false);
    const status = await getAlertStatus();
    if (!granted || status?.notificationsEnabled === false) await openNotificationSettings();
    else void registerPushNotifications().catch(() => undefined);
    refresh();
  };

  return (
    <Notice actions={[{ label: "Turn on notifications", onPress: () => void fix() }]} icon="bell-off" title="Notifications are off" tone="error">
      {"You will not be told when Location stops.\nনোটিফিকেশন বন্ধ আছে, তাই কোনো সতর্কতা পাবেন না।"}
    </Notice>
  );
}
