import Feather from "@expo/vector-icons/Feather";
import { Image, ImageBackground, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { DevelopmentCredit } from "../components/ui";
import { fonts } from "../theme/typography";

const WEBSITE_URL = "https://harrington.com.co/";
const upcoming = [
  { title: "Smart visit workflow", detail: "Client purpose, outcome, notes and follow-up in one guided flow.", icon: "clipboard" as const },
  { title: "Daily visit planner", detail: "Assigned clients, priorities and a clear field agenda.", icon: "map" as const },
  { title: "Expense claims", detail: "Submit field expenses and receipts for review.", icon: "credit-card" as const },
];

export function DiscoverScreen() {
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <View style={styles.shell}>
        <ScrollView contentContainerStyle={styles.content}>
          <ImageBackground
            imageStyle={styles.heroImage}
            resizeMode="cover"
            source={require("../../assets/prestige-faucet-discover.webp")}
            style={styles.hero}
          >
            <View style={styles.heroShade} />
            <View style={styles.brandPlate}>
              <Image resizeMode="contain" source={require("../../assets/harrington-wordmark.png")} style={styles.wordmark} />
              <Text style={styles.eyebrow}>DISCOVER</Text>
            </View>
            <View style={styles.heroCopy}>
              <Text style={styles.kicker}>BATHWARE & KITCHENWARE</Text>
              <Text style={styles.title}>Prestige for every refined space.</Text>
              <Text style={styles.subtitle}>Explore Harrington collections, experience centres and inspiration for modern living.</Text>
            </View>
          </ImageBackground>

          <View style={styles.actions}>
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`${WEBSITE_URL}shop/`)} style={({ pressed }) => [styles.primary, pressed && styles.pressed]}>
              <Text style={styles.primaryText}>Explore collections</Text>
              <Feather color="#07120F" name="arrow-up-right" size={18} />
            </Pressable>
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(WEBSITE_URL)} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
              <Text style={styles.secondaryText}>Open harrington.com.co</Text>
              <Feather color="#D8B26A" name="globe" size={17} />
            </Pressable>
          </View>

          <View style={styles.promiseRow}>
            <View style={styles.promiseIcon}><Feather color="#D8B26A" name="award" size={17} /></View>
            <View style={styles.promiseCopy}>
              <Text style={styles.promiseTitle}>Experience centres · Dhaka</Text>
              <Text style={styles.promiseBody}>Discover live displays, project consultation, delivery and installation support.</Text>
            </View>
          </View>
          <View style={styles.upcomingSection}>
            <View style={styles.upcomingHeading}><View><Text style={styles.upcomingKicker}>PRODUCT ROADMAP</Text><Text style={styles.upcomingTitle}>Coming soon</Text></View><View style={styles.stagingBadge}><Text style={styles.stagingText}>STAGING</Text></View></View>
            {upcoming.map((item) => <View key={item.title} style={styles.upcomingCard}><View style={styles.upcomingIcon}><Feather color="#D8B26A" name={item.icon} size={18} /></View><View style={styles.upcomingCopy}><Text style={styles.upcomingCardTitle}>{item.title}</Text><Text style={styles.upcomingDetail}>{item.detail}</Text></View><Feather color="#5F6E67" name="clock" size={15} /></View>)}
          </View>
          <View style={styles.creditWrap}><DevelopmentCredit /></View>
        </ScrollView>
        <FieldBottomNav current="Discover" />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 },
  shell: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 34 },
  hero: { height: 570, justifyContent: "space-between", overflow: "hidden" },
  heroImage: { opacity: 0.92 },
  heroShade: { backgroundColor: "rgba(0,10,8,0.48)", bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
  brandPlate: { alignSelf: "flex-start", paddingHorizontal: 22, paddingTop: 24 },
  wordmark: { height: 37, tintColor: "#F4F1E9", width: 195 },
  eyebrow: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.8, marginLeft: 1, marginTop: 2 },
  heroCopy: { padding: 24, paddingBottom: 30 },
  kicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.5 },
  title: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 30, lineHeight: 38, marginTop: 10, maxWidth: 330 },
  subtitle: { color: "#D7DDD9", fontFamily: fonts.regular, fontSize: 12, lineHeight: 20, marginTop: 12, maxWidth: 315 },
  actions: { gap: 12, padding: 20, paddingTop: 24 },
  primary: { alignItems: "center", backgroundColor: "#D8B26A", borderRadius: 13, flexDirection: "row", justifyContent: "space-between", minHeight: 54, paddingHorizontal: 17 },
  primaryText: { color: "#07120F", fontFamily: fonts.extraBold, fontSize: 13 },
  secondary: { alignItems: "center", borderColor: "rgba(216,178,106,0.45)", borderRadius: 13, borderWidth: 1, flexDirection: "row", justifyContent: "space-between", minHeight: 52, paddingHorizontal: 17 },
  secondaryText: { color: "#F4F1E9", fontFamily: fonts.bold, fontSize: 12 },
  pressed: { opacity: 0.72 },
  promiseRow: { borderTopColor: "rgba(255,255,255,0.10)", borderTopWidth: 1, flexDirection: "row", gap: 13, marginHorizontal: 20, marginTop: 8, paddingVertical: 20 },
  promiseIcon: { alignItems: "center", backgroundColor: "#10251E", borderRadius: 22, height: 44, justifyContent: "center", width: 44 },
  promiseCopy: { flex: 1 },
  promiseTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 12 },
  promiseBody: { color: "#8F9D97", fontFamily: fonts.regular, fontSize: 12, lineHeight: 19, marginTop: 5 },
  upcomingSection: { marginHorizontal: 20, marginTop: 12 },
  upcomingHeading: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  upcomingKicker: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 9, letterSpacing: 1.2 },
  upcomingTitle: { color: "#F4F1E9", fontFamily: fonts.semibold, fontSize: 18, marginTop: 3 },
  stagingBadge: { backgroundColor: "#15251F", borderRadius: 999, paddingHorizontal: 9, paddingVertical: 6 },
  stagingText: { color: "#8F9D97", fontFamily: fonts.bold, fontSize: 8, letterSpacing: 0.7 },
  upcomingCard: { alignItems: "center", borderBottomColor: "rgba(255,255,255,0.08)", borderBottomWidth: 1, flexDirection: "row", gap: 11, paddingVertical: 14 },
  upcomingIcon: { alignItems: "center", backgroundColor: "#10251E", borderRadius: 20, height: 40, justifyContent: "center", width: 40 },
  upcomingCopy: { flex: 1 },
  upcomingCardTitle: { color: "#E9ECE8", fontFamily: fonts.semibold, fontSize: 12 },
  upcomingDetail: { color: "#829089", fontFamily: fonts.regular, fontSize: 10, lineHeight: 16, marginTop: 3 },
  creditWrap: { paddingHorizontal: 20, paddingBottom: 8 },
});
