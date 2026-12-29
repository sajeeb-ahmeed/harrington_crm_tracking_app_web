import { Image, Linking, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { DevelopmentCredit, Row, SectionTitle } from "../components/ui";
import { makeStyles } from "../theme";
import { fonts } from "../theme/typography";

const WEBSITE_URL = "https://harrington.com.co/";
const upcoming = [
  { title: "Smart visit workflow", detail: "Purpose, outcome, notes and follow-up of a client visit in one place.", icon: "clipboard" as const },
  { title: "Daily visit planner", detail: "The clients to see today, in order.", icon: "map" as const },
  { title: "Expense claims", detail: "Send field expenses and receipts for review.", icon: "credit-card" as const },
];
const open = (path = "") => void Linking.openURL(`${WEBSITE_URL}${path}`).catch(() => undefined);

export function DiscoverScreen() {
  const styles = useStyles();
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Image accessibilityLabel="Harrington kitchen tap" resizeMode="cover" source={require("../../assets/prestige-faucet-discover.webp")} style={styles.picture} />
        <View style={styles.body}>
          <Text accessibilityRole="header" style={styles.title}>Harrington collections</Text>
          <Text style={styles.subtitle}>Bathware and kitchenware to show your customers.</Text>
          <Row icon="grid" onPress={() => open("shop/")} title="Browse collections" />
          <Row icon="map" onPress={() => open("contact/")} title="Experience centres in Dhaka" />
          <Row icon="globe" last onPress={() => open()} title="harrington.com.co" />
          <SectionTitle>Coming soon</SectionTitle>
          {upcoming.map((item, index) => <Row detail={item.detail} icon={item.icon} key={item.title} last={index === upcoming.length - 1} title={item.title} />)}
          <DevelopmentCredit />
        </View>
      </ScrollView>
      <FieldBottomNav current="Discover" />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  content: { flexGrow: 1 },
  picture: { backgroundColor: c.surface, height: 300, width: "100%" },
  body: { paddingHorizontal: 20 },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4, marginTop: 24 },
  subtitle: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, marginBottom: 12, marginTop: 6 },
}));
