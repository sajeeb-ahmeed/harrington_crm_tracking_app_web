import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { apiJson, userFacingError } from "../api/client";
import { Notice, Page, Row, SectionTitle } from "../components/ui";
import { lengthOf } from "../components/workday";
import type { RootStackParamList } from "../navigation";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";

type Props = NativeStackScreenProps<RootStackParamList, "Performance">;
type Performance = {
  rangeDays: number;
  generatedAt: string;
  summary: { workingMinutes: number; activeDays: number; completedVisits: number; completedFollowUps: number; completedTasks: number; averageMinutesPerActiveDay: number };
  days: Array<{ date: string; workingMinutes: number }>;
  achievements: Array<{ key: string; title: string; detail: string }>;
};

const CHART_HEIGHT = 124;
const dayOf = (date: string, format: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", format);

function Chart({ days }: { days: Performance["days"] }) {
  const styles = useStyles();
  const most = Math.max(60, ...days.map((day) => day.workingMinutes));
  const week = days.length <= 7;
  return (
    <View accessibilityLabel={`Working hours per day, at most ${lengthOf(most)} in one day`} accessible>
      <View style={[styles.chart, !week && styles.chartMonth]}>
        {days.map((day) => (
          <View key={day.date} style={styles.column}>
            {week && day.workingMinutes ? <Text allowFontScaling={false} style={styles.small}>{day.workingMinutes >= 60 ? `${Number((day.workingMinutes / 60).toFixed(1))}h` : `${day.workingMinutes}m`}</Text> : null}
            <View style={[styles.bar, !week && styles.barMonth, !day.workingMinutes && styles.barEmpty, { height: Math.max(3, day.workingMinutes / most * CHART_HEIGHT) }]} />
          </View>
        ))}
      </View>
      {week
        ? <View style={styles.labels}>{days.map((day) => <Text allowFontScaling={false} key={day.date} style={[styles.small, styles.dayLabel]}>{dayOf(day.date, { weekday: "short" })}</Text>)}</View>
        : <View style={[styles.labels, styles.labelsMonth]}><Text style={styles.small}>{days[0] ? dayOf(days[0].date, { day: "numeric", month: "short" }) : ""}</Text><Text style={styles.small}>Today</Text></View>}
    </View>
  );
}

export function PerformanceScreen({ navigation }: Props) {
  const [range, setRange] = useState<7 | 30>(7);
  const [data, setData] = useState<Performance | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const c = useTheme();
  const styles = useStyles();
  const load = useCallback(async (days: 7 | 30) => apiJson<Performance>(`/api/mobile/performance?range=${days}`), []);
  useEffect(() => {
    let current = true;
    setError("");
    load(range)
      .then((result) => { if (current) setData(result); })
      .catch((reason) => { if (current) setError(userFacingError(reason, "Your performance could not be loaded. Please try again.")); });
    return () => { current = false; };
  }, [attempt, load, range]);

  const summary = data?.summary;
  return (
    <Page onBack={() => navigation.goBack()} title="My performance">
      <View accessibilityRole="tablist" style={styles.ranges}>
        {([7, 30] as const).map((days) => (
          <Pressable accessibilityRole="tab" accessibilityState={{ selected: range === days }} key={days} onPress={() => setRange(days)} style={[styles.range, range === days && styles.rangeOn]}><Text style={[styles.rangeText, range === days && styles.rangeTextOn]}>{days} days</Text></Pressable>
        ))}
      </View>
      {error ? <View style={styles.error}><Notice actions={[{ label: "Try again", onPress: () => setAttempt((count) => count + 1) }]} tone="error">{error}</Notice></View> : null}
      {data && summary ? (
        <View style={data.rangeDays !== range && styles.waiting}>
          <Text style={styles.total}>{lengthOf(summary.workingMinutes)}</Text>
          <Text style={styles.muted}>{summary.activeDays ? `${summary.activeDays} active day${summary.activeDays > 1 ? "s" : ""}, about ${lengthOf(summary.averageMinutesPerActiveDay)} a day` : "No work recorded in these days"}</Text>
          <Chart days={data.days} />
          <Row icon="briefcase" title="Client visits" value={String(summary.completedVisits)} />
          <Row icon="check-square" title="Tasks" value={String(summary.completedTasks)} />
          <Row icon="repeat" last title="Follow-ups" value={String(summary.completedFollowUps)} />
          {data.achievements.length ? (
            <>
              <SectionTitle>Milestones</SectionTitle>
              {data.achievements.map((item, index) => <Row detail={item.detail} icon="award" key={item.key} last={index === data.achievements.length - 1} title={item.title} />)}
            </>
          ) : null}
        </View>
      ) : error ? null : <ActivityIndicator color={c.ink} style={styles.loading} />}
    </Page>
  );
}

const useStyles = makeStyles((c) => ({
  ranges: { alignSelf: "flex-start", backgroundColor: c.surface, borderRadius: 12, flexDirection: "row", padding: 4 },
  range: { borderRadius: 9, justifyContent: "center", minHeight: 38, paddingHorizontal: 17 },
  rangeOn: { backgroundColor: c.bg },
  rangeText: { color: c.muted, fontFamily: fonts.semibold, fontSize: 14 },
  rangeTextOn: { color: c.text },
  error: { marginTop: 16 },
  waiting: { opacity: 0.45 },
  loading: { marginTop: 90 },
  total: { color: c.text, fontFamily: fonts.semibold, fontSize: 43, fontVariant: ["tabular-nums"], letterSpacing: -0.9, lineHeight: 52, marginTop: 16 },
  muted: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  chart: { alignItems: "flex-end", flexDirection: "row", gap: 10, height: CHART_HEIGHT + 24, marginTop: 22 },
  chartMonth: { gap: 3 },
  column: { flex: 1, gap: 5, justifyContent: "flex-end" },
  bar: { backgroundColor: c.fill, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, borderTopLeftRadius: 7, borderTopRightRadius: 7 },
  barMonth: { borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  barEmpty: { backgroundColor: c.tick, borderRadius: 2 },
  small: { color: c.muted, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, textAlign: "center" },
  labels: { flexDirection: "row", gap: 10, marginBottom: 8, marginTop: 6 },
  labelsMonth: { justifyContent: "space-between" },
  dayLabel: { flex: 1 },
}));
