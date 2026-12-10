import Feather from "@expo/vector-icons/Feather";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { useAppStore } from "../state/store";
import { serverClockOffsetMs } from "../api/clock";
import { fonts } from "../theme/typography";
import type { RootStackParamList } from "../navigation";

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

export function VisitsScreen() {
  const state = useAppStore();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [clock, setClock] = useState(Date.now());

  useEffect(() => {
    if (!state.attendanceCheckedIn) return;
    const timer = setInterval(() => setClock(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [state.attendanceCheckedIn]);

  const workedSeconds = useMemo(() => {
    const generatedAt = state.workingSummaryGeneratedAt
      ? new Date(state.workingSummaryGeneratedAt).getTime()
      : clock;
    return state.todayWorkingSeconds + (state.attendanceCheckedIn
      ? Math.max(0, Math.floor((clock + serverClockOffsetMs() - generatedAt) / 1_000))
      : 0);
  }, [clock, state.attendanceCheckedIn, state.todayWorkingSeconds, state.workingSummaryGeneratedAt]);

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <View style={styles.shell}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.brandPlate}>
            <Image resizeMode="contain" source={require("../../assets/harrington-wordmark.png")} style={styles.wordmark} />
            <Text style={styles.eyebrow}>FIELD · VISITS</Text>
          </View>

          <Text style={styles.kicker}>TODAY'S ACTIVITY</Text>
          <Text style={styles.title}>Field visits</Text>
          <Text style={styles.subtitle}>A clear record of every working session completed today.</Text>

          <View style={styles.totalRow}>
            <View>
              <Text style={styles.totalLabel}>TOTAL WORKING TIME</Text>
              <Text style={styles.totalValue}>{formatDuration(workedSeconds)}</Text>
            </View>
            <View style={[styles.statusChip, state.attendanceCheckedIn && styles.statusChipActive]}>
              <Text style={[styles.statusText, state.attendanceCheckedIn && styles.statusTextActive]}>
                {state.attendanceCheckedIn ? "ACTIVE" : "COMPLETE"}
              </Text>
            </View>
          </View>

          <Pressable accessibilityRole="button" onPress={() => navigation.push("Performance")} style={({ pressed }) => [styles.performanceCard, pressed && styles.performanceCardPressed]}>
            <View style={styles.performanceIcon}><Feather color="#D8B26A" name="bar-chart-2" size={20} /></View>
            <View style={styles.performanceCopy}><Text style={styles.performanceTitle}>My performance</Text><Text style={styles.performanceBody}>Working time, completed work and personal milestones.</Text></View>
            <Feather color="#D8B26A" name="chevron-right" size={20} />
          </Pressable>

          <View style={styles.list}>
            {state.todaySessions.length > 0 ? state.todaySessions.map((session, index) => {
              const sessionSeconds = session.status === "OPEN"
                ? Math.max(session.workingSeconds, Math.floor((clock + serverClockOffsetMs() - new Date(session.checkInTime).getTime()) / 1_000))
                : session.workingSeconds;
              return (
                <View key={session.id} style={[styles.sessionRow, index === state.todaySessions.length - 1 && styles.sessionRowLast]}>
                  <View style={styles.sessionIcon}>
                    <Feather color="#D8B26A" name="clock" size={17} />
                  </View>
                  <View style={styles.sessionCopy}>
                    <Text style={styles.sessionTitle}>Work session {state.todaySessions.length - index}</Text>
                    <Text style={styles.sessionTime}>{timeLabel(session.checkInTime)} · {session.checkOutTime ? timeLabel(session.checkOutTime) : "Active now"}</Text>
                  </View>
                  <View style={styles.sessionMeta}>
                    <Text style={styles.sessionDuration}>{formatDuration(sessionSeconds)}</Text>
                    <Text style={[styles.sessionState, session.status === "OPEN" && styles.sessionStateActive]}>
                      {session.status === "OPEN" ? "ACTIVE" : "COMPLETED"}
                    </Text>
                  </View>
                </View>
              );
            }) : (
              <View style={styles.empty}>
                <Feather color="#D8B26A" name="calendar" size={24} />
                <Text style={styles.emptyTitle}>No field visits yet</Text>
                <Text style={styles.emptyBody}>Your check-in sessions will appear here.</Text>
              </View>
            )}
          </View>
        </ScrollView>
        <FieldBottomNav current="Visits" />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 },
  shell: { flex: 1 },
  content: { flexGrow: 1, padding: 20, paddingBottom: 36 },
  brandPlate: { alignSelf: "flex-start", marginBottom: 34, paddingTop: 6 },
  wordmark: { height: 36, tintColor: "#F4F1E9", width: 190 },
  eyebrow: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.8, marginLeft: 1, marginTop: 3 },
  kicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.6 },
  title: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 30, marginTop: 8 },
  subtitle: { color: "#9BA7A2", fontFamily: fonts.regular, fontSize: 12, lineHeight: 20, marginTop: 8, maxWidth: 320 },
  totalRow: { alignItems: "center", borderBottomColor: "rgba(216,178,106,0.22)", borderBottomWidth: 1, flexDirection: "row", justifyContent: "space-between", paddingVertical: 28 },
  totalLabel: { color: "#8F9D97", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.2 },
  totalValue: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 32, fontVariant: ["tabular-nums"], marginTop: 5 },
  statusChip: { backgroundColor: "#17231F", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  statusChipActive: { backgroundColor: "#103C2D" },
  statusText: { color: "#8F9D97", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.8 },
  statusTextActive: { color: "#9FD5B9" },
  list: { marginTop: 10 },
  performanceCard: { alignItems: "center", backgroundColor: "#10241D", borderColor: "rgba(216,178,106,0.22)", borderRadius: 15, borderWidth: 1, flexDirection: "row", gap: 11, marginTop: 16, padding: 13 },
  performanceCardPressed: { opacity: 0.7 },
  performanceIcon: { alignItems: "center", backgroundColor: "#173128", borderRadius: 20, height: 40, justifyContent: "center", width: 40 },
  performanceCopy: { flex: 1 },
  performanceTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 13 },
  performanceBody: { color: "#8F9D97", fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, marginTop: 3 },
  sessionRow: { alignItems: "center", borderBottomColor: "rgba(255,255,255,0.10)", borderBottomWidth: 1, flexDirection: "row", gap: 12, paddingVertical: 18 },
  sessionRowLast: { borderBottomWidth: 0 },
  sessionIcon: { alignItems: "center", backgroundColor: "#10251E", borderRadius: 22, height: 44, justifyContent: "center", width: 44 },
  sessionCopy: { flex: 1 },
  sessionTitle: { color: "#EDEAE1", fontFamily: fonts.semibold, fontSize: 14 },
  sessionTime: { color: "#8F9D97", fontFamily: fonts.regular, fontSize: 12, marginTop: 5 },
  sessionMeta: { alignItems: "flex-end" },
  sessionDuration: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 12 },
  sessionState: { color: "#8F9D97", fontFamily: fonts.bold, fontSize: 9, letterSpacing: 0.7, marginTop: 5 },
  sessionStateActive: { color: "#9FD5B9" },
  empty: { alignItems: "center", gap: 8, paddingVertical: 52 },
  emptyTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 20 },
  emptyBody: { color: "#8F9D97", fontFamily: fonts.regular, fontSize: 12 },
});
