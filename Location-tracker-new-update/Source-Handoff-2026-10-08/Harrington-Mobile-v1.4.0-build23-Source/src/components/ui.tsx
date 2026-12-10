import type { PropsWithChildren, ReactNode } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { fonts } from "../theme/typography";

export const colors = {
  navy: "#005432",
  ink: "#17332A",
  blue: "#006F45",
  paleBlue: "#EAF4EF",
  green: "#006F45",
  paleGreen: "#E7F3EC",
  amber: "#99601B",
  paleAmber: "#FFF4E3",
  red: "#B5463C",
  paper: "#F4F7F5",
  white: "#FFFFFF",
  line: "#DCE7E1",
  muted: "#64776F",
  soft: "#EDF3F0",
  deepGreen: "#003F2C",
} as const;

export function Screen({
  children,
  scroll = true,
  keyboard = false,
}: PropsWithChildren<{ scroll?: boolean; keyboard?: boolean }>) {
  const content = scroll ? (
    <ScrollView
      contentContainerStyle={styles.screenContent}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={styles.screenContent}>{children}</View>
  );
  return (
    <SafeAreaView style={styles.safe}>
      {keyboard ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {content}
        </KeyboardAvoidingView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

export function BrandHeader({ eyebrow }: { eyebrow: string }) {
  return (
    <View style={styles.brandHeader}>
      <Image
        accessibilityLabel="Harrington"
        resizeMode="contain"
        source={require("../../assets/harrington-wordmark.png")}
        style={styles.brandWordmark}
      />
      <Text style={styles.eyebrow}>{eyebrow}</Text>
    </View>
  );
}

export function DevelopmentCredit() {
  return (
    <View accessibilityLabel="Developed by sajib.dev.cv" style={styles.developmentCredit}>
      <Text style={styles.developmentCreditText}>
        Developed by <Text style={styles.developmentCreditName}>sajib.dev.cv</Text>
      </Text>
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  loading = false,
  disabled = false,
  tone = "primary",
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  tone?: "primary" | "secondary" | "danger";
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tone === "secondary" && styles.buttonSecondary,
        tone === "danger" && styles.buttonDanger,
        (disabled || loading) && styles.buttonDisabled,
        pressed && styles.buttonPressed,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          color={tone === "secondary" ? colors.navy : colors.white}
        />
      ) : (
        <Text
          style={[
            styles.buttonText,
            tone === "secondary" && styles.buttonTextSecondary,
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Card({
  children,
  title,
  action,
}: PropsWithChildren<{ title?: string; action?: ReactNode }>) {
  return (
    <View style={styles.card}>
      {(title || action) && (
        <View style={styles.cardHeader}>
          {title ? <Text style={styles.cardTitle}>{title}</Text> : <View />}
          {action}
        </View>
      )}
      {children}
    </View>
  );
}

export function FieldRow({
  label,
  value,
  last = false,
}: {
  label: string;
  value: string;
  last?: boolean;
}) {
  return (
    <View style={[styles.fieldRow, last && styles.fieldRowLast]}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.fieldValue}>{value}</Text>
    </View>
  );
}

export function Notice({
  children,
  tone = "info",
}: PropsWithChildren<{ tone?: "info" | "warning" | "error" | "success" }>) {
  return (
    <View
      style={[
        styles.notice,
        tone === "warning" && styles.noticeWarning,
        tone === "error" && styles.noticeError,
        tone === "success" && styles.noticeSuccess,
      ]}
    >
      <Text style={styles.noticeText}>{children}</Text>
    </View>
  );
}

export const sharedStyles = StyleSheet.create({
  title: {
    color: colors.navy,
    fontFamily: fonts.display,
    fontSize: 28,
    letterSpacing: -0.35,
    lineHeight: 34,
  },
  subtitle: {
    color: colors.muted,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 22,
    marginTop: 8,
  },
  label: {
    color: colors.ink,
    fontFamily: fonts.semibold,
    fontSize: 12,
    letterSpacing: 0.15,
    marginBottom: 8,
  },
  input: {
    backgroundColor: "#F9FBFA",
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    fontFamily: fonts.medium,
    fontSize: 14,
    minHeight: 50,
    paddingHorizontal: 14,
  },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { backgroundColor: colors.paper, flex: 1 },
  screenContent: {
    flexGrow: 1,
    gap: 14,
    padding: 18,
    paddingBottom: 32,
  },
  brandHeader: { alignItems: "flex-start", gap: 4 },
  brandWordmark: { height: 31, width: 165 },
  eyebrow: { color: colors.muted, fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.5, marginLeft: 42 },
  developmentCredit: { alignItems: "center", borderTopColor: "rgba(216,178,106,0.18)", borderTopWidth: 1, marginTop: 4, paddingHorizontal: 14, paddingTop: 16 },
  developmentCreditText: { color: "#7E8D87", fontFamily: fonts.medium, fontSize: 11, letterSpacing: 0.25 },
  developmentCreditName: { color: "#D8B26A", fontFamily: fonts.extraBold },
  button: {
    alignItems: "center",
    backgroundColor: colors.blue,
    borderRadius: 13,
    elevation: 1,
    justifyContent: "center",
    minHeight: 52,
    paddingHorizontal: 18,
  },
  buttonSecondary: { backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1, elevation: 0 },
  buttonDanger: { backgroundColor: colors.red },
  buttonDisabled: { opacity: 0.5 },
  buttonPressed: { opacity: 0.9, transform: [{ scale: 0.985 }] },
  buttonText: { color: colors.white, fontFamily: fonts.extraBold, fontSize: 14, letterSpacing: 0.15 },
  buttonTextSecondary: { color: colors.navy },
  card: {
    backgroundColor: colors.white,
    borderColor: colors.line,
    borderRadius: 16,
    borderWidth: 1,
    elevation: 0,
    padding: 16,
    shadowColor: "#073025",
    shadowOffset: { height: 2, width: 0 },
    shadowOpacity: 0.03,
    shadowRadius: 8,
  },
  cardHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 12 },
  cardTitle: { color: colors.navy, fontFamily: fonts.semibold, fontSize: 17, letterSpacing: -0.1 },
  fieldRow: { borderBottomColor: colors.line, borderBottomWidth: 1, gap: 8, paddingVertical: 12 },
  fieldRowLast: { borderBottomWidth: 0, paddingBottom: 0 },
  fieldLabel: { color: colors.muted, fontFamily: fonts.bold, fontSize: 11, letterSpacing: 0.6, textTransform: "uppercase" },
  fieldValue: { color: colors.ink, fontFamily: fonts.medium, fontSize: 14 },
  notice: { backgroundColor: colors.paleBlue, borderRadius: 12, padding: 13 },
  noticeWarning: { backgroundColor: colors.paleAmber },
  noticeError: { backgroundColor: "#FBECEC" },
  noticeSuccess: { backgroundColor: colors.paleGreen },
  noticeText: { color: colors.ink, fontFamily: fonts.medium, fontSize: 12, lineHeight: 19 },
});
