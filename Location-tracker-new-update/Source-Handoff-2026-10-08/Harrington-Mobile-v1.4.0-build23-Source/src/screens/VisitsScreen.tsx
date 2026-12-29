import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { Row } from "../components/ui";
import { useWorkday } from "../components/useWorkday";
import { dateOf, lengthOf, spanOf } from "../components/workday";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { makeStyles } from "../theme";
import { fonts } from "../theme/typography";

export function VisitsScreen() {
  const place = useAppStore((state) => state.currentPlace || state.currentZone);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { now, serverTime, workedSeconds, sessions } = useWorkday();
  const styles = useStyles();

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.top}><Text accessibilityRole="header" style={styles.title}>Visits</Text></View>
        <Text style={styles.muted}>{dateOf(now)}</Text>
        <Text style={styles.worked}>{lengthOf(workedSeconds / 60)}</Text>
        <Text style={styles.muted}>worked today</Text>

        <View style={styles.list}>
          {sessions.length ? sessions.map((session) => {
            const open = session.status === "OPEN";
            const seconds = open ? Math.max(session.workingSeconds, (serverTime - new Date(session.checkInTime).getTime()) / 1_000) : session.workingSeconds;
            return (
              <Row
                detail={open ? place || "Working now" : session.closureType === "AUTO_CLOSED" ? "Checked out automatically" : null}
                key={session.id}
                title={spanOf(session.checkInTime, open ? null : session.checkOutTime)}
                value={lengthOf(seconds / 60)}
              />
            );
          }) : (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No visits yet today</Text>
              <Text style={styles.muted}>Each time you check in, it is listed here.</Text>
            </View>
          )}
        </View>

        <Row detail="Hours, finished work and milestones" icon="bar-chart-2" last onPress={() => navigation.push("Performance")} title="My performance" />
      </ScrollView>
      <FieldBottomNav current="Visits" />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  content: { flexGrow: 1, paddingBottom: 24, paddingHorizontal: 20 },
  top: { height: 60, justifyContent: "center" },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4 },
  muted: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  worked: { color: c.text, fontFamily: fonts.semibold, fontSize: 43, fontVariant: ["tabular-nums"], letterSpacing: -0.9, lineHeight: 52, marginTop: 14 },
  list: { marginBottom: 18, marginTop: 18 },
  empty: { borderBottomColor: c.line, borderBottomWidth: 1, borderTopColor: c.line, borderTopWidth: 1, gap: 2, paddingVertical: 26 },
  emptyTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21 },
}));
