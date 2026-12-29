import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Pressable, Text, View } from "react-native";
import { Page, SectionTitle } from "../components/ui";
import type { RootStackParamList } from "../navigation";
import { makeStyles, setAppearance, useAppearance } from "../theme";
import { MODES, themeOf, TONES } from "../theme/palette";
import { fonts } from "../theme/typography";

/** The look of the app on this phone. It changes at once and is kept for the next start. */
export function AppearanceScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "Appearance">) {
  const mode = useAppearance((state) => state.mode);
  const tone = useAppearance((state) => state.tone);
  const dark = useAppearance((state) => state.theme.dark);
  const styles = useStyles();
  return (
    <Page onBack={() => navigation.goBack()} title="Appearance">
      <View accessibilityLabel="Example of a chat in this look" accessible style={styles.preview}>
        <View style={styles.bubble}><Text style={styles.text}>Is the display ready?</Text></View>
        <View style={[styles.bubble, styles.mine]}><Text style={[styles.text, styles.textMine]}>Yes, sending a photo.</Text></View>
      </View>

      <SectionTitle>Theme</SectionTitle>
      <View accessibilityRole="radiogroup">
        {MODES.map((item, index) => (
          <Pressable accessibilityRole="radio" accessibilityState={{ checked: mode === item.mode }} key={item.mode} onPress={() => setAppearance({ mode: item.mode })} style={({ pressed }) => [styles.option, index === MODES.length - 1 && styles.optionLast, pressed && styles.pressed]}>
            <Text style={styles.optionText}>{item.label}</Text>
            <View style={[styles.radio, mode === item.mode && styles.radioOn]} />
          </Pressable>
        ))}
      </View>

      <SectionTitle>Colour</SectionTitle>
      <View accessibilityRole="radiogroup" style={styles.tones}>
        {TONES.map((item) => (
          <Pressable accessibilityLabel={item.label} accessibilityRole="radio" accessibilityState={{ checked: tone === item.tone }} key={item.tone} onPress={() => setAppearance({ tone: item.tone })} style={({ pressed }) => [styles.tone, pressed && styles.pressed]}>
            <View style={[styles.halo, tone === item.tone && styles.haloOn]}><View style={[styles.swatch, { backgroundColor: themeOf(dark, item.tone).fill }]} /></View>
            <Text style={[styles.toneText, tone === item.tone && styles.toneTextOn]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.note}>Changes only this phone. You can switch back any time.</Text>
    </Page>
  );
}

const useStyles = makeStyles((c) => ({
  preview: { backgroundColor: c.surface, borderRadius: 20, gap: 9, marginTop: 4, padding: 14 },
  bubble: { alignSelf: "flex-start", backgroundColor: c.bg, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 },
  mine: { alignSelf: "flex-end", backgroundColor: c.fill },
  text: { color: c.text, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  textMine: { color: c.onFill },
  option: { alignItems: "center", borderBottomColor: c.line, borderBottomWidth: 1, flexDirection: "row", justifyContent: "space-between", minHeight: 52 },
  optionLast: { borderBottomWidth: 0 },
  optionText: { color: c.text, fontFamily: fonts.medium, fontSize: 15 },
  radio: { borderColor: c.tick, borderRadius: 11, borderWidth: 2, height: 22, width: 22 },
  radioOn: { borderColor: c.dark ? c.ink : c.fill, borderWidth: 7 },
  tones: { flexDirection: "row", justifyContent: "space-between", marginTop: 8 },
  tone: { alignItems: "center", flex: 1, gap: 7 },
  halo: { alignItems: "center", borderColor: "transparent", borderRadius: 29, borderWidth: 2.5, height: 57, justifyContent: "center", width: 57 },
  haloOn: { borderColor: c.text },
  swatch: { borderRadius: 23, height: 46, width: 46 },
  toneText: { color: c.muted, fontFamily: fonts.medium, fontSize: 13 },
  toneTextOn: { color: c.text },
  pressed: { opacity: 0.6 },
  note: { color: c.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginTop: 26 },
}));
