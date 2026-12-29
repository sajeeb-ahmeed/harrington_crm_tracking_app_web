import Feather from "@expo/vector-icons/Feather";
import type { ComponentProps, PropsWithChildren, ReactElement, ReactNode } from "react";
import { ActivityIndicator, Image, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View, type RefreshControlProps, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";

export type IconName = keyof typeof Feather.glyphMap;

export function Wordmark({ height = 23 }: { height?: number }) {
  const c = useTheme();
  return <Image accessibilityLabel="Harrington" resizeMode="contain" source={require("../../assets/harrington-wordmark.png")} style={{ height, tintColor: c.text, width: height * 5.3 }} />;
}

/** A small page with a way back; the tab pages have their own top. */
export function Page({ title, onBack, right, refreshControl, footer, children }: PropsWithChildren<{ title: string; onBack: () => void; right?: ReactNode; refreshControl?: ReactElement<RefreshControlProps>; /** Stays at the bottom, above the keyboard. */ footer?: ReactNode }>) {
  const c = useTheme();
  const styles = useStyles();
  return (
    <SafeAreaView edges={["top", "left", "right", "bottom"]} style={styles.safe}>
      <View style={styles.pageTop}>
        <Pressable accessibilityLabel="Back" accessibilityRole="button" hitSlop={10} onPress={onBack} style={({ pressed }) => pressed && styles.pressed}><Feather color={c.text} name="arrow-left" size={23} /></Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.pageTitle}>{title}</Text>
        {right}
      </View>
      <KeyboardAvoidingView behavior="height" style={styles.flex}>
        <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled" refreshControl={refreshControl} showsVerticalScrollIndicator={false}>{children}</ScrollView>
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function PrimaryButton({ label, onPress, loading = false, disabled = false, tone = "primary" }: { label: string; onPress: () => void; loading?: boolean; disabled?: boolean; tone?: "primary" | "secondary" | "bare" }) {
  const c = useTheme();
  const styles = useStyles();
  const color = tone === "primary" ? c.onFill : tone === "bare" ? c.ink : c.text;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [styles.button, tone === "secondary" && styles.buttonSoft, tone === "bare" && styles.buttonBare, (disabled || loading) && styles.disabled, pressed && styles.buttonPressed]}
    >
      {loading ? <ActivityIndicator color={color} /> : <Text style={[styles.buttonText, { color }]}>{label}</Text>}
    </Pressable>
  );
}

/** One line of a list: what it is, what it says, and where it leads. */
export function Row({ icon, title, detail, value, onPress, danger = false, last = false, busy = false, accessibilityLabel, accessibilityHint, right }: {
  icon?: IconName;
  title: string;
  detail?: string | null;
  value?: string | null;
  onPress?: () => void;
  danger?: boolean;
  last?: boolean;
  busy?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  right?: ReactNode;
}) {
  const c = useTheme();
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  // On a narrow phone or with large text the value goes under the title, so no word is broken.
  const under = Boolean(value) && (title.length * 7.9 + (value?.length ?? 0) * 7.1) * fontScale + 82 > width - 40;
  const line = (
    <>
      {icon ? <Feather color={danger ? c.danger : c.ink} name={icon} size={21} /> : null}
      <View style={styles.flex}>
        <Text style={[styles.rowTitle, danger && styles.danger]}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
        {value && under ? <Text style={styles.rowDetail}>{value}</Text> : null}
      </View>
      {value && !under ? <Text numberOfLines={2} style={styles.rowValue}>{value}</Text> : null}
      {right}
      {busy ? <ActivityIndicator color={c.muted} size="small" /> : onPress && !right && !danger ? <Feather color={c.muted} name="chevron-right" size={19} /> : null}
    </>
  );
  const style = [styles.row, last && styles.rowLast];
  if (!onPress) return <View accessibilityLabel={accessibilityLabel} accessible style={style}>{line}</View>;
  return <Pressable accessibilityHint={accessibilityHint} accessibilityLabel={accessibilityLabel} accessibilityRole="button" disabled={busy} onPress={onPress} style={({ pressed }) => [style, pressed && styles.pressed]}>{line}</Pressable>;
}

export function SectionTitle({ children }: PropsWithChildren) {
  const styles = useStyles();
  return <Text accessibilityRole="header" style={styles.section}>{children}</Text>;
}

/** Something to know now, in the page's own calm voice; only the icon says how serious it is. */
export function Notice({ children, title, tone = "info", icon, actions }: PropsWithChildren<{ title?: string; tone?: "info" | "warning" | "error" | "success"; icon?: IconName; actions?: Array<{ label: string; onPress: () => void; disabled?: boolean }> }>) {
  const c = useTheme();
  const styles = useStyles();
  const mark = icon ?? (tone === "error" ? "alert-circle" : tone === "warning" ? "alert-triangle" : tone === "success" ? "check-circle" : "info");
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Feather color={tone === "error" ? c.danger : tone === "warning" ? c.now : c.ink} name={mark} size={19} style={styles.noticeIcon} />
      <View style={styles.flex}>
        {title ? <Text style={styles.noticeTitle}>{title}</Text> : null}
        {typeof children === "string" ? <Text style={[styles.noticeText, !title && styles.noticeAlone]}>{children}</Text> : children}
        {actions?.length ? <View style={styles.noticeActions}>{actions.map((action) => <TextButton disabled={action.disabled} key={action.label} label={action.label} onPress={action.onPress} />)}</View> : null}
      </View>
    </View>
  );
}

export function TextButton({ label, onPress, disabled = false, centered = false }: { label: string; onPress: () => void; disabled?: boolean; centered?: boolean }) {
  const styles = useStyles();
  return <Pressable accessibilityRole="button" disabled={disabled} hitSlop={8} onPress={onPress} style={({ pressed }) => [styles.textButton, (pressed || disabled) && styles.pressed]}><Text style={[styles.textButtonText, centered && styles.centered]}>{label}</Text></Pressable>;
}

export function Field({ label, multiline = false, right, ...props }: { label: string; right?: ReactNode } & ComponentProps<typeof TextInput>) {
  const c = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.input, multiline && styles.inputTall]}>
        <TextInput accessibilityLabel={label} placeholderTextColor={c.muted} selectionColor={c.ink} {...props} multiline={multiline} style={[styles.inputText, multiline && styles.inputTextTall]} textAlignVertical={multiline ? "top" : "center"} />
        {right}
      </View>
    </View>
  );
}

export function DevelopmentCredit() {
  const styles = useStyles();
  return <Text accessibilityLabel="Developed by sajib.dev.cv" style={styles.credit}>Developed by <Text style={styles.creditName}>sajib.dev.cv</Text></Text>;
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1 },
  safe: { backgroundColor: c.bg, flex: 1 },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.45 },
  danger: { color: c.danger },
  pageTop: { alignItems: "center", flexDirection: "row", gap: 14, height: 60, paddingHorizontal: 20 },
  pageTitle: { color: c.text, flex: 1, fontFamily: fonts.semibold, fontSize: 18 },
  pageContent: { flexGrow: 1, paddingBottom: 28, paddingHorizontal: 20, paddingTop: 4 },
  footer: { paddingBottom: 16, paddingHorizontal: 20, paddingTop: 10 },
  button: { alignItems: "center", backgroundColor: c.fill, borderRadius: 16, justifyContent: "center", minHeight: 56, paddingHorizontal: 18, paddingVertical: 10 },
  buttonSoft: { backgroundColor: c.surface },
  buttonBare: { backgroundColor: "transparent" },
  buttonPressed: { opacity: 0.86, transform: [{ scale: 0.985 }] },
  buttonText: { fontFamily: fonts.semibold, fontSize: 17, textAlign: "center" },
  row: { alignItems: "center", borderBottomColor: c.line, borderBottomWidth: 1, flexDirection: "row", gap: 14, minHeight: 54, paddingVertical: 13 },
  rowLast: { borderBottomWidth: 0 },
  rowTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21 },
  rowDetail: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 19 },
  rowValue: { color: c.muted, flexShrink: 1, fontFamily: fonts.regular, fontSize: 14.5, maxWidth: "40%", textAlign: "right" },
  section: { color: c.text, fontFamily: fonts.semibold, fontSize: 15, marginBottom: 4, marginTop: 22 },
  notice: { backgroundColor: c.surface, borderRadius: 16, flexDirection: "row", gap: 12, padding: 14 },
  noticeIcon: { marginTop: 1 },
  noticeTitle: { color: c.text, fontFamily: fonts.semibold, fontSize: 14.5, lineHeight: 21 },
  noticeText: { color: c.muted, fontFamily: fonts.regular, fontSize: 13.5, lineHeight: 20 },
  noticeAlone: { color: c.text },
  noticeActions: { flexDirection: "row", flexWrap: "wrap", gap: 20, marginTop: 6 },
  centered: { textAlign: "center" },
  textButton: { justifyContent: "center", minHeight: 34 },
  textButtonText: { color: c.ink, fontFamily: fonts.semibold, fontSize: 14.5 },
  field: { marginBottom: 18 },
  label: { color: c.text, fontFamily: fonts.semibold, fontSize: 14, marginBottom: 7 },
  input: { alignItems: "center", backgroundColor: c.surface, borderRadius: 14, flexDirection: "row", gap: 10, minHeight: 54, paddingHorizontal: 16 },
  inputTall: { alignItems: "flex-start" },
  inputText: { color: c.text, flex: 1, fontFamily: fonts.regular, fontSize: 15.5, minHeight: 52, paddingVertical: 0 },
  inputTextTall: { minHeight: 108, paddingVertical: 14 },
  credit: { color: c.muted, fontFamily: fonts.regular, fontSize: 12.5, paddingVertical: 20, textAlign: "center" },
  creditName: { color: c.text, fontFamily: fonts.semibold },
}));
