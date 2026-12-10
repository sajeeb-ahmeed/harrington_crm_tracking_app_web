import Feather from "@expo/vector-icons/Feather";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { apiJson, userFacingError } from "../api/client";
import type { RootStackParamList } from "../navigation";
import { fonts } from "../theme/typography";

type Props = NativeStackScreenProps<RootStackParamList, "Performance">;
type Performance = {
  rangeDays: number;
  generatedAt: string;
  summary: { workingMinutes: number; activeDays: number; completedVisits: number; completedFollowUps: number; completedTasks: number; averageMinutesPerActiveDay: number };
  days: Array<{ date: string; workingMinutes: number }>;
  achievements: Array<{ key: string; title: string; detail: string }>;
};

const duration = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`;

export function PerformanceScreen({ navigation }: Props) {
  const [range, setRange] = useState<7 | 30>(7);
  const [data, setData] = useState<Performance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try { setData(await apiJson<Performance>(`/api/mobile/performance?range=${range}`)); }
    catch (reason) { setError(userFacingError(reason, "Your performance summary is temporarily unavailable.")); }
    finally { setLoading(false); }
  }, [range]);
  useEffect(() => { void load(); }, [load]);
  const chartDays = useMemo(() => data?.days.slice(-7) || [], [data]);
  const maxMinutes = Math.max(60, ...chartDays.map((day) => day.workingMinutes));
  return <SafeAreaView edges={["top", "left", "right", "bottom"]} style={styles.safe}>
    <View style={styles.header}><Pressable accessibilityLabel="Back" onPress={() => navigation.goBack()} style={styles.back}><Feather color="#D8B26A" name="arrow-left" size={22} /></Pressable><View><Text style={styles.kicker}>MY PERFORMANCE</Text><Text style={styles.title}>Progress overview</Text></View></View>
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.rangeRow}>{([7, 30] as const).map((value) => <Pressable key={value} onPress={() => setRange(value)} style={[styles.rangeButton, range === value && styles.rangeButtonActive]}><Text style={[styles.rangeText, range === value && styles.rangeTextActive]}>{value === 7 ? "7 days" : "30 days"}</Text></Pressable>)}</View>
      {loading ? <View style={styles.loading}><ActivityIndicator color="#D8B26A" /><Text style={styles.loadingText}>Preparing your summary…</Text></View> : error || !data ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text><Pressable onPress={() => void load()}><Text style={styles.retry}>Try again</Text></Pressable></View> : <>
        <View style={styles.heroCard}><Text style={styles.heroLabel}>WORKING TIME</Text><Text style={styles.heroValue}>{duration(data.summary.workingMinutes)}</Text><Text style={styles.heroMeta}>{data.summary.activeDays} active days · {duration(data.summary.averageMinutesPerActiveDay)} average</Text><View style={styles.chart}>{chartDays.map((day) => <View key={day.date} style={styles.barColumn}><View style={styles.barTrack}><View style={[styles.bar, { height: `${Math.max(day.workingMinutes ? 8 : 2, Math.min(100, (day.workingMinutes / maxMinutes) * 100))}%` }]} /></View><Text style={styles.barLabel}>{new Date(`${day.date}T12:00:00`).toLocaleDateString([], { weekday: "short" }).slice(0, 2)}</Text></View>)}</View></View>
        <View style={styles.statsGrid}><Stat icon="briefcase" label="Visits" value={data.summary.completedVisits} /><Stat icon="check-square" label="Tasks" value={data.summary.completedTasks} /><Stat icon="repeat" label="Follow-ups" value={data.summary.completedFollowUps} /><Stat icon="calendar" label="Active days" value={data.summary.activeDays} /></View>
        <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Achievements</Text><Text style={styles.sectionMeta}>{data.achievements.length}</Text></View>
        {data.achievements.length ? data.achievements.map((item) => <View key={item.key} style={styles.achievement}><View style={styles.achievementIcon}><Feather color="#D8B26A" name="award" size={18} /></View><View style={styles.achievementCopy}><Text style={styles.achievementTitle}>{item.title}</Text><Text style={styles.achievementDetail}>{item.detail}</Text></View></View>) : <View style={styles.empty}><Feather color="#718079" name="activity" size={22} /><Text style={styles.emptyTitle}>Your next milestone is in progress</Text><Text style={styles.emptyBody}>Completed work sessions, visits and tasks build this summary automatically.</Text></View>}
      </>}
    </ScrollView>
  </SafeAreaView>;
}

function Stat({ icon, label, value }: { icon: keyof typeof Feather.glyphMap; label: string; value: number }) { return <View style={styles.stat}><Feather color="#D8B26A" name={icon} size={17} /><Text style={styles.statValue}>{value}</Text><Text style={styles.statLabel}>{label}</Text></View>; }

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 }, header: { alignItems: "center", borderBottomColor: "rgba(216,178,106,0.18)", borderBottomWidth: 1, flexDirection: "row", minHeight: 74, paddingHorizontal: 12 }, back: { alignItems: "center", height: 44, justifyContent: "center", marginRight: 8, width: 40 }, kicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 9, letterSpacing: 1.3 }, title: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 20, marginTop: 3 }, content: { padding: 16, paddingBottom: 40 },
  rangeRow: { alignSelf: "flex-start", backgroundColor: "#111F1A", borderRadius: 12, flexDirection: "row", padding: 4 }, rangeButton: { borderRadius: 9, paddingHorizontal: 16, paddingVertical: 9 }, rangeButtonActive: { backgroundColor: "#D8B26A" }, rangeText: { color: "#85928C", fontFamily: fonts.bold, fontSize: 10 }, rangeTextActive: { color: "#07120F" },
  loading: { alignItems: "center", gap: 10, paddingVertical: 80 }, loadingText: { color: "#8E9A95", fontFamily: fonts.regular, fontSize: 11 }, error: { alignItems: "center", backgroundColor: "#301A18", borderRadius: 14, gap: 12, marginTop: 18, padding: 20 }, errorText: { color: "#F2C9C4", fontFamily: fonts.medium, fontSize: 12, textAlign: "center" }, retry: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 11 },
  heroCard: { backgroundColor: "#103326", borderColor: "rgba(216,178,106,0.24)", borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 18 }, heroLabel: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 9, letterSpacing: 1.4 }, heroValue: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 36, letterSpacing: -1, marginTop: 6 }, heroMeta: { color: "#9CAB9F", fontFamily: fonts.regular, fontSize: 11, marginTop: 5 }, chart: { alignItems: "flex-end", flexDirection: "row", gap: 8, height: 118, marginTop: 22 }, barColumn: { alignItems: "center", flex: 1, gap: 6, height: "100%", justifyContent: "flex-end" }, barTrack: { backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 5, flex: 1, justifyContent: "flex-end", overflow: "hidden", width: "100%" }, bar: { backgroundColor: "#D8B26A", borderRadius: 5, width: "100%" }, barLabel: { color: "#7F8D86", fontFamily: fonts.bold, fontSize: 9 },
  statsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 12 }, stat: { backgroundColor: "#101F1A", borderColor: "rgba(255,255,255,0.08)", borderRadius: 14, borderWidth: 1, padding: 13, width: "48%" }, statValue: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 23, marginTop: 10 }, statLabel: { color: "#8D9A94", fontFamily: fonts.medium, fontSize: 10, marginTop: 3 },
  sectionRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 6, marginTop: 24 }, sectionTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 15 }, sectionMeta: { color: "#8E9A95", fontFamily: fonts.medium, fontSize: 10 }, achievement: { alignItems: "center", borderBottomColor: "rgba(255,255,255,0.08)", borderBottomWidth: 1, flexDirection: "row", gap: 11, paddingVertical: 13 }, achievementIcon: { alignItems: "center", backgroundColor: "#173128", borderRadius: 20, height: 40, justifyContent: "center", width: 40 }, achievementCopy: { flex: 1 }, achievementTitle: { color: "#ECEEEA", fontFamily: fonts.semibold, fontSize: 12 }, achievementDetail: { color: "#8D9A94", fontFamily: fonts.regular, fontSize: 10, lineHeight: 16, marginTop: 3 }, empty: { alignItems: "center", gap: 8, padding: 38 }, emptyTitle: { color: "#E7EAE6", fontFamily: fonts.semibold, fontSize: 13, textAlign: "center" }, emptyBody: { color: "#84918B", fontFamily: fonts.regular, fontSize: 10, lineHeight: 16, textAlign: "center" },
});
