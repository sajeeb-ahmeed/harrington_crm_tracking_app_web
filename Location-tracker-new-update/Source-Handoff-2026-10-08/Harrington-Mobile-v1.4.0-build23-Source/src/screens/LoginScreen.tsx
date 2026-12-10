import Feather from "@expo/vector-icons/Feather";
import { useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { login } from "../api/auth";
import { userFacingError } from "../api/client";
import { DevicePreferences, Session } from "../auth/session";
import { Notice, PrimaryButton, colors } from "../components/ui";
import { useAppStore } from "../state/store";
import { fonts } from "../theme/typography";
import { getTrackingPermissions, requestTrackingPermissions } from "../tracking/permissions";
import { reportPermissionState } from "../tracking/service";
import { requestBatteryReliability } from "../tracking/nativeReliability";

export function LoginScreen() {
  const { height, width } = useWindowDimensions();
  const compact = height < 700 || width < 360;
  const set = useAppStore((state) => state.set);
  const authNotice = useAppStore((state) => state.authNotice);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (!email.trim() || !password) {
      setError("Enter your work email and password.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const account = await login(email, password);
      const consent = await DevicePreferences.getConsent(account.id);
      if (consent) {
        // Re-confirm device access for a returning employee, but never sign
        // them straight back out: a denied or OEM-specific permission screen
        // used to make sign-in look broken on some phones. Missing access is
        // shown on Home with a one-tap fix, and check-in still requires it.
        try {
          let permissions = await getTrackingPermissions();
          if (!permissions.foreground) {
            permissions = await requestTrackingPermissions();
          }
          await reportPermissionState(permissions).catch(() => undefined);
          if (permissions.foreground) {
            await requestBatteryReliability().catch(() => false);
          }
        } catch {
          // Home reconciliation repeats this check.
        }
      }
      await Session.clearAuthNotice();
      set({ authenticated: true, account, consented: Boolean(consent), authNotice: null });
    } catch (cause) {
      setError(userFacingError(cause, "Sign-in could not be completed. Please try again.", "sign-in"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.flex}>
        <ScrollView contentContainerStyle={[styles.content, compact && styles.contentCompact]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Image accessibilityElementsHidden source={require("../../assets/harrington-mark.png")} style={styles.backgroundMark} />

          <View style={styles.brandBlock}>
            <Image accessibilityLabel="Harrington" resizeMode="contain" source={require("../../assets/harrington-wordmark.png")} style={[styles.wordmark, compact && styles.wordmarkCompact]} />
            <Text style={styles.brandEyebrow}>FIELD OPERATIONS</Text>
          </View>

          <View style={[styles.hero, compact && styles.heroCompact]}>
            <View style={[styles.secureChip, compact && styles.secureChipCompact]}>
              <Feather color="#D8B26A" name="shield" size={13} />
              <Text style={styles.secureChipText}>SECURE COMPANY ACCESS</Text>
            </View>
            <Text style={[styles.title, compact && styles.titleCompact]}>Welcome to your field workspace.</Text>
            <Text style={[styles.subtitle, compact && styles.subtitleCompact]}>Check in, stay connected and manage your day with Harrington.</Text>
          </View>

          <View style={[styles.card, compact && styles.cardCompact]}>
            <Text style={styles.cardTitle}>Sign in</Text>
            <Text style={styles.cardSubtitle}>Use your Harrington CRM credentials.</Text>

            <View style={styles.form}>
              <View style={styles.field}>
                <Text style={styles.label}>Work email</Text>
                <View style={styles.inputShell}>
                  <Feather color="#6F8078" name="mail" size={18} />
                  <TextInput
                    autoCapitalize="none"
                    autoComplete="email"
                    keyboardType="email-address"
                    onChangeText={setEmail}
                    placeholder="name@company.com"
                    placeholderTextColor="#8B9A93"
                    returnKeyType="next"
                    style={styles.input}
                    value={email}
                  />
                </View>
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>Password</Text>
                <View style={styles.inputShell}>
                  <Feather color="#6F8078" name="lock" size={18} />
                  <TextInput
                    autoCapitalize="none"
                    autoComplete="current-password"
                    onChangeText={setPassword}
                    onSubmitEditing={() => void submit()}
                    placeholder="Your password"
                    placeholderTextColor="#8B9A93"
                    returnKeyType="done"
                    secureTextEntry={!passwordVisible}
                    style={styles.input}
                    value={password}
                  />
                  <Pressable
                    accessibilityLabel={passwordVisible ? "Hide password" : "Show password"}
                    accessibilityRole="button"
                    hitSlop={10}
                    onPress={() => setPasswordVisible((visible) => !visible)}
                    style={({ pressed }) => pressed && styles.pressed}
                  >
                    <Feather color="#6F8078" name={passwordVisible ? "eye-off" : "eye"} size={18} />
                  </Pressable>
                </View>
              </View>

              {error || authNotice ? <Notice tone="error">{error || authNotice}</Notice> : null}
              <PrimaryButton disabled={!email.trim() || !password} label="Continue securely" loading={loading} onPress={() => void submit()} />
            </View>

            <View style={styles.privacyRow}>
              <Feather color={colors.green} name="check-circle" size={14} />
              <Text style={styles.privacy}>Your password is never stored on this device.</Text>
            </View>
          </View>

          <Text style={styles.footer}>HARRINGTON · PRIVATE FIELD NETWORK</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#041A14", flex: 1 },
  flex: { flex: 1 },
  content: { flexGrow: 1, overflow: "hidden", paddingBottom: 26, paddingHorizontal: 22, paddingTop: 14 },
  contentCompact: { paddingHorizontal: 16, paddingTop: 10 },
  backgroundMark: { height: 340, opacity: 0.035, position: "absolute", right: -100, top: 48, width: 320 },
  brandBlock: { alignSelf: "flex-start" },
  wordmark: { height: 39, tintColor: "#F5F2E9", width: 205 },
  wordmarkCompact: { height: 29, width: 158 },
  brandEyebrow: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 2.4, marginLeft: 46, marginTop: 3 },
  hero: { marginTop: 38, maxWidth: 350 },
  heroCompact: { marginTop: 14 },
  secureChip: { alignItems: "center", alignSelf: "flex-start", backgroundColor: "rgba(216,178,106,0.09)", borderColor: "rgba(216,178,106,0.25)", borderRadius: 999, borderWidth: 1, flexDirection: "row", gap: 8, paddingHorizontal: 11, paddingVertical: 7 },
  secureChipCompact: { paddingHorizontal: 10, paddingVertical: 6 },
  secureChipText: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.05 },
  title: { color: "#F5F2E9", fontFamily: fonts.semibold, fontSize: 30, letterSpacing: -0.4, lineHeight: 37, marginTop: 18 },
  titleCompact: { fontSize: 24, lineHeight: 28, marginTop: 12 },
  subtitle: { color: "#A8B5AF", fontFamily: fonts.regular, fontSize: 13, lineHeight: 21, marginTop: 12, maxWidth: 320 },
  subtitleCompact: { fontSize: 12, lineHeight: 18, marginTop: 8 },
  card: { backgroundColor: "#F5F8F6", borderColor: "rgba(255,255,255,0.18)", borderRadius: 20, borderWidth: 1, elevation: 3, marginTop: 28, padding: 20, shadowColor: "#000000", shadowOffset: { height: 6, width: 0 }, shadowOpacity: 0.14, shadowRadius: 16 },
  cardCompact: { borderRadius: 18, marginTop: 14, padding: 16 },
  cardTitle: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 22, lineHeight: 28 },
  cardSubtitle: { color: colors.muted, fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, marginTop: 3 },
  form: { gap: 16, marginTop: 22 },
  field: { gap: 8 },
  label: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 0.15 },
  inputShell: { alignItems: "center", backgroundColor: colors.white, borderColor: "#D8E4DE", borderRadius: 13, borderWidth: 1, flexDirection: "row", gap: 11, minHeight: 52, paddingHorizontal: 14 },
  input: { color: colors.ink, flex: 1, fontFamily: fonts.regular, fontSize: 14, minHeight: 50, paddingVertical: 0 },
  pressed: { opacity: 0.55 },
  privacyRow: { alignItems: "center", flexDirection: "row", gap: 8, justifyContent: "center", marginTop: 18 },
  privacy: { color: colors.muted, fontFamily: fonts.regular, fontSize: 12, lineHeight: 18 },
  footer: { color: "#74867E", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.35, marginTop: "auto", paddingTop: 28, textAlign: "center" },
});
