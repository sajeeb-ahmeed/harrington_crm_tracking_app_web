import Feather from "@expo/vector-icons/Feather";
import { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { registerPushNotifications, requestNotificationPermission } from "../notifications/service";
import { getAlertStatus, openNotificationSettings } from "../tracking/nativeReliability";
import { fonts } from "../theme/typography";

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
    <Pressable accessibilityRole="button" onPress={() => void fix()} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <Feather color="#F2C9C4" name="bell-off" size={20} />
      <View style={styles.copy}>
        <Text style={styles.title}>Notifications are off</Text>
        <Text style={styles.body}>You will not be told when Location stops. Tap to turn notifications on.</Text>
        <Text style={styles.body}>নোটিফিকেশন বন্ধ আছে। চালু করতে এখানে চাপুন।</Text>
      </View>
      <Feather color="#F2C9C4" name="chevron-right" size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { alignItems: "center", backgroundColor: "rgba(120,24,18,0.55)", borderColor: "rgba(242,201,196,0.45)", borderRadius: 14, borderWidth: 1, flexDirection: "row", gap: 12, marginHorizontal: 20, marginTop: 12, padding: 14 },
  copy: { flex: 1 },
  title: { color: "#FFFFFF", fontFamily: fonts.semibold, fontSize: 15 },
  body: { color: "#F2D9D6", fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, marginTop: 3 },
  pressed: { opacity: 0.8 },
});
