import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, RefreshControl, Switch, Text, View } from "react-native";
import { apiJson, userFacingError } from "../api/client";
import { dayLabel } from "../chat/timeline";
import { Notice, Page, Row, SectionTitle, type IconName } from "../components/ui";
import { timeOf } from "../components/workday";
import type { RootStackParamList } from "../navigation";
import { notificationPermissionStatus, pushRegistrationStatus, registerPushNotifications, unregisterPushNotifications } from "../notifications/service";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";

type Props = NativeStackScreenProps<RootStackParamList, "Notifications">;
type NotificationItem = { id: string; type: string; title: string; message: string; priority: string; actionUrl?: string | null; readAt: string | null; createdAt: string };

const iconOf = (type: string): IconName => /CALL/.test(type) ? "phone"
  : /^CHAT/.test(type) ? "message-circle"
    : /LOCATION|TRACKING|SYNC/.test(type) ? "map-pin"
      : /TASK/.test(type) ? "check-square"
        : /LEAVE/.test(type) ? "calendar" : "bell";

export function NotificationsScreen({ navigation }: Props) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const c = useTheme();
  const styles = useStyles();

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

  const days = useMemo(() => {
    const groups: Array<{ day: string; items: NotificationItem[] }> = [];
    for (const item of items) {
      const day = dayLabel(new Date(item.createdAt), new Date());
      const last = groups[groups.length - 1];
      if (last?.day === day) last.items.push(item); else groups.push({ day, items: [item] });
    }
    return groups;
  }, [items]);

  return (
    <Page
      onBack={() => navigation.goBack()}
      refreshControl={<RefreshControl colors={[c.ink]} onRefresh={() => { setRefreshing(true); void load(); }} progressBackgroundColor={c.raised} refreshing={refreshing} />}
      title="Notifications"
    >
      <Row
        detail={alertsEnabled ? "New messages, calls and work updates." : permissionGranted ? "Off. Turn on to get messages and calls on this phone." : "Allow notifications to get messages and calls."}
        icon={alertsEnabled ? "bell" : "bell-off"}
        last
        right={busy ? <ActivityIndicator color={c.ink} size="small" /> : <Switch accessibilityLabel="Alerts on this phone" disabled={loading} onValueChange={() => void toggleAlerts()} thumbColor={c.onFill} trackColor={{ false: c.tick, true: c.dark ? c.ink : c.fill }} value={alertsEnabled} />}
        title="Alerts on this phone"
      />
      {error ? <Notice tone="error">{error}</Notice> : null}
      {loading ? <ActivityIndicator color={c.ink} style={styles.loading} /> : days.length ? days.map((group) => (
        <View key={group.day}>
          <SectionTitle>{group.day}</SectionTitle>
          {group.items.map((item, index) => (
            <Row
              accessibilityLabel={`${item.readAt ? "" : "New. "}${item.title}. ${item.message}`}
              detail={item.message}
              icon={item.priority === "CRITICAL" ? "alert-circle" : iconOf(item.type)}
              key={item.id}
              last={index === group.items.length - 1}
              onPress={item.readAt ? undefined : () => void markRead(item)}
              right={item.readAt ? undefined : <View style={styles.unread} />}
              title={item.title}
              value={timeOf(item.createdAt)}
            />
          ))}
        </View>
      )) : (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>Nothing new</Text>
          <Text style={styles.emptyBody}>Work updates appear here.</Text>
        </View>
      )}
    </Page>
  );
}

const useStyles = makeStyles((c) => ({
  loading: { marginTop: 70 },
  unread: { backgroundColor: c.dark ? c.ink : c.fill, borderRadius: 5, height: 9, width: 9 },
  empty: { alignItems: "center", gap: 2, paddingVertical: 80 },
  emptyTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24 },
  emptyBody: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
}));
