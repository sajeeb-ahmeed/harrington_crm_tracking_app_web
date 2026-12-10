import Feather from "@expo/vector-icons/Feather";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { apiJson, userFacingError } from "../api/client";
import type { RootStackParamList } from "../navigation";
import { notificationPermissionStatus, pushRegistrationStatus, registerPushNotifications, unregisterPushNotifications } from "../notifications/service";
import { fonts } from "../theme/typography";

type Props = NativeStackScreenProps<RootStackParamList, "Notifications">;
type NotificationItem = { id: string; type: string; title: string; message: string; priority: string; actionUrl?: string | null; readAt: string | null; createdAt: string };

const timeLabel = (value: string) => new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function NotificationsScreen({ navigation }: Props) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [result, permission, registration] = await Promise.all([
        apiJson<{ notifications: NotificationItem[] }>("/api/notifications?page=1&limit=50"),
        notificationPermissionStatus(),
        pushRegistrationStatus().catch(() => ({ registered: false })),
      ]);
      setItems(result.notifications || []);
      setPermissionGranted(permission);
      setAlertsEnabled(permission && registration.registered);
    } catch (reason) {
      setError(userFacingError(reason, "Notifications could not be loaded."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toggleAlerts = async () => {
    setBusy(true);
    setError("");
    try {
      if (alertsEnabled) {
        await unregisterPushNotifications();
        setAlertsEnabled(false);
      } else {
        await registerPushNotifications();
        setPermissionGranted(true);
        setAlertsEnabled(true);
      }
    } catch (reason) {
      setError(userFacingError(reason, "Alert settings could not be updated."));
    } finally {
      setBusy(false);
    }
  };

  const markRead = async (item: NotificationItem) => {
    if (item.readAt) return;
    const readAt = new Date().toISOString();
    setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, readAt } : entry));
    await apiJson("/api/notifications", { method: "PATCH", body: JSON.stringify({ id: item.id, read: true }) }).catch(() => undefined);
  };

  return (
    <SafeAreaView edges={["top", "left", "right", "bottom"]} style={styles.safe}>
      <View style={styles.header}>
        <Pressable accessibilityLabel="Back" onPress={() => navigation.goBack()} style={styles.back}><Feather color="#D8B26A" name="arrow-left" size={22} /></Pressable>
        <View style={styles.headerCopy}><Text style={styles.kicker}>OPERATIONAL INBOX</Text><Text style={styles.title}>Notifications</Text></View>
      </View>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} tintColor="#D8B26A" onRefresh={() => { setRefreshing(true); void load(); }} />}>
        <View style={styles.pushCard}>
          <View style={[styles.pushIcon, alertsEnabled && styles.pushIconActive]}><Feather color={alertsEnabled ? "#B9DDC9" : "#D8B26A"} name={alertsEnabled ? "bell" : "bell-off"} size={20} /></View>
          <View style={styles.pushCopy}><Text style={styles.pushTitle}>{alertsEnabled ? "Device alerts are on" : "Enable device alerts"}</Text><Text style={styles.pushBody}>{alertsEnabled ? "New messages and operational updates can reach this company device." : permissionGranted ? "Reconnect this device to Harrington alerts." : "Choose when Harrington may show message and operational alerts."}</Text></View>
          <Pressable disabled={busy} onPress={() => void toggleAlerts()} style={[styles.toggle, alertsEnabled && styles.toggleActive]}>{busy ? <ActivityIndicator color="#07120F" size="small" /> : <Text style={[styles.toggleText, alertsEnabled && styles.toggleTextActive]}>{alertsEnabled ? "ON" : "ENABLE"}</Text>}</Pressable>
        </View>
        {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}
        <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Recent updates</Text><Text style={styles.sectionMeta}>{items.filter((item) => !item.readAt).length} new</Text></View>
        {loading ? <View style={styles.loading}><ActivityIndicator color="#D8B26A" /></View> : items.length ? items.map((item) => (
          <Pressable key={item.id} onPress={() => void markRead(item)} style={[styles.item, !item.readAt && styles.itemUnread]}>
            <View style={[styles.signal, item.priority === "CRITICAL" && styles.signalCritical]} />
            <View style={styles.itemCopy}><Text style={styles.itemTitle}>{item.title}</Text><Text style={styles.itemBody}>{item.message}</Text><Text style={styles.itemMeta}>{item.type.replaceAll("_", " ")} · {timeLabel(item.createdAt)}</Text></View>
            {!item.readAt ? <View style={styles.newDot} /> : null}
          </Pressable>
        )) : <View style={styles.empty}><Feather color="#D8B26A" name="check-circle" size={25} /><Text style={styles.emptyTitle}>You are up to date</Text><Text style={styles.emptyBody}>New operational updates will appear here.</Text></View>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 },
  header: { alignItems: "center", borderBottomColor: "rgba(216,178,106,0.18)", borderBottomWidth: 1, flexDirection: "row", minHeight: 74, paddingHorizontal: 13 },
  back: { alignItems: "center", height: 44, justifyContent: "center", width: 40 },
  headerCopy: { marginLeft: 8 },
  kicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 9, letterSpacing: 1.3 },
  title: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 20, marginTop: 3 },
  content: { padding: 16, paddingBottom: 36 },
  pushCard: { alignItems: "center", backgroundColor: "#10231C", borderColor: "rgba(216,178,106,0.22)", borderRadius: 16, borderWidth: 1, flexDirection: "row", gap: 11, padding: 13 },
  pushIcon: { alignItems: "center", backgroundColor: "rgba(216,178,106,0.10)", borderRadius: 20, height: 40, justifyContent: "center", width: 40 },
  pushIconActive: { backgroundColor: "#154936" },
  pushCopy: { flex: 1 },
  pushTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 13 },
  pushBody: { color: "#94A19B", fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, marginTop: 3 },
  toggle: { alignItems: "center", backgroundColor: "#D8B26A", borderRadius: 999, minWidth: 62, paddingHorizontal: 10, paddingVertical: 9 },
  toggleActive: { backgroundColor: "#1C4939" },
  toggleText: { color: "#07120F", fontFamily: fonts.bold, fontSize: 9 },
  toggleTextActive: { color: "#B9DDC9" },
  error: { backgroundColor: "#341C1A", borderRadius: 12, marginTop: 12, padding: 11 },
  errorText: { color: "#F2C9C4", fontFamily: fonts.medium, fontSize: 11, lineHeight: 17 },
  sectionRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 8, marginTop: 24 },
  sectionTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 15 },
  sectionMeta: { color: "#8E9A95", fontFamily: fonts.medium, fontSize: 10 },
  loading: { alignItems: "center", padding: 40 },
  item: { alignItems: "flex-start", borderBottomColor: "rgba(255,255,255,0.08)", borderBottomWidth: 1, flexDirection: "row", gap: 10, paddingVertical: 14 },
  itemUnread: { backgroundColor: "rgba(18,62,46,0.26)" },
  signal: { backgroundColor: "#D8B26A", borderRadius: 3, height: 6, marginTop: 6, width: 6 },
  signalCritical: { backgroundColor: "#D36B61" },
  itemCopy: { flex: 1 },
  itemTitle: { color: "#F1EEE6", fontFamily: fonts.semibold, fontSize: 13 },
  itemBody: { color: "#A0ACA6", fontFamily: fonts.regular, fontSize: 11, lineHeight: 17, marginTop: 4 },
  itemMeta: { color: "#69766F", fontFamily: fonts.medium, fontSize: 9, marginTop: 7, textTransform: "capitalize" },
  newDot: { backgroundColor: "#53A97C", borderRadius: 4, height: 8, marginTop: 5, width: 8 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 56 },
  emptyTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 17 },
  emptyBody: { color: "#8E9A95", fontFamily: fonts.regular, fontSize: 11 },
});
