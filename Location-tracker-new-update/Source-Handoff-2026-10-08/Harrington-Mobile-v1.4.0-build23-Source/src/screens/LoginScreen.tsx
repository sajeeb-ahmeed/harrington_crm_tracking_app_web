import Feather from "@expo/vector-icons/Feather";
import { useState } from "react";
import { Image, KeyboardAvoidingView, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { login } from "../api/auth";
import { userFacingError } from "../api/client";
import { DevicePreferences, Session } from "../auth/session";
import { Field, Notice, PrimaryButton, Wordmark } from "../components/ui";
import { useAppStore } from "../state/store";
import { makeStyles, useTheme } from "../theme";
import { fonts } from "../theme/typography";
import { getTrackingPermissions, requestTrackingPermissions } from "../tracking/permissions";
import { reportPermissionState } from "../tracking/service";
import { requestBatteryReliability } from "../tracking/nativeReliability";

export function LoginScreen() {
  const { height, width } = useWindowDimensions();
  const compact = height < 700 || width < 340;
  const c = useTheme();
  const styles = useStyles();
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
      <Image accessibilityElementsHidden importantForAccessibility="no-hide-descendants" resizeMode="contain" source={require("../../assets/harrington-mark.png")} style={styles.mark} />
      <KeyboardAvoidingView behavior="height" style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={[styles.brand, compact && styles.brandCompact]}><Wordmark height={30} /></View>
          <Text accessibilityRole="header" style={styles.title}>Sign in</Text>
          <Text style={styles.subtitle}>Use the work email and password your office gave you.</Text>
          <Field autoCapitalize="none" autoComplete="email" keyboardType="email-address" label="Work email" onChangeText={setEmail} placeholder="name@company.com" returnKeyType="next" value={email} />
          <Field
            autoCapitalize="none"
            autoComplete="current-password"
            label="Password"
            onChangeText={setPassword}
            onSubmitEditing={() => void submit()}
            placeholder="Your password"
            returnKeyType="done"
            right={(
              <Pressable accessibilityLabel={passwordVisible ? "Hide password" : "Show password"} accessibilityRole="button" hitSlop={12} onPress={() => setPasswordVisible((visible) => !visible)} style={({ pressed }) => pressed && styles.pressed}>
                <Feather color={c.muted} name={passwordVisible ? "eye-off" : "eye"} size={20} />
              </Pressable>
            )}
            secureTextEntry={!passwordVisible}
            value={password}
          />
          {error || authNotice ? <View style={styles.notice}><Notice tone="error">{error || authNotice || ""}</Notice></View> : null}
          <View style={styles.button}><PrimaryButton disabled={!email.trim() || !password} label="Sign in" loading={loading} onPress={() => void submit()} /></View>
          <Text style={styles.privacy}>Your location is recorded only while you are checked in.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1, overflow: "hidden" },
  flex: { flex: 1 },
  mark: { bottom: -96, height: 261, position: "absolute", right: -34, tintColor: c.surface, width: 236 },
  content: { flexGrow: 1, paddingBottom: 28, paddingHorizontal: 20 },
  brand: { marginBottom: 74, marginTop: 52 },
  brandCompact: { marginBottom: 34, marginTop: 24 },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4 },
  subtitle: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, marginBottom: 30, marginTop: 6 },
  notice: { marginBottom: 14 },
  button: { marginTop: 8 },
  pressed: { opacity: 0.55 },
  privacy: { color: c.muted, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginTop: 22 },
}));
