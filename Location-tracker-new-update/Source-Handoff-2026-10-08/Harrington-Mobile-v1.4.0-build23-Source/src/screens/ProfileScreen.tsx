import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { logout } from "../api/auth";
import { apiJson } from "../api/client";
import { Session } from "../auth/session";
import { Avatar } from "../chat/components/Avatar";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { useReliability } from "../components/TrackingReliabilityCard";
import { DevelopmentCredit, Notice, Row } from "../components/ui";
import { ENV } from "../config/env";
import type { RootStackParamList } from "../navigation";
import { notificationPermissionStatus, pushRegistrationStatus } from "../notifications/service";
import { useAppStore } from "../state/store";
import { makeStyles, useAppearance } from "../theme";
import { MODES } from "../theme/palette";
import { fonts } from "../theme/typography";
import { stopTrackingForLogout } from "../tracking/service";
import type { Account } from "../types/contracts";
import { useAppUpdate } from "../updates/appUpdate";

export function ProfileScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const state = useAppStore();
  const mode = useAppearance((look) => look.mode);
  const offer = useAppUpdate((update) => update.offer);
  const { check, ready } = useReliability(true);
  const [alerts, setAlerts] = useState<boolean | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const styles = useStyles();
  const account = state.account;

  useFocusEffect(useCallback(() => {
    let current = true;
    void Promise.all([notificationPermissionStatus(), pushRegistrationStatus().catch(() => null)])
      .then(([allowed, push]) => { if (current) setAlerts(allowed && push?.registered !== false); })
      .catch(() => undefined);
    // The office can change a name, photo or designation too.
    void apiJson<{ profile: Partial<Account> }>("/api/profile").then(async ({ profile }) => {
      const known = useAppStore.getState().account;
      if (!current || !known || profile.id !== known.id) return;
      const next: Account = { ...known, name: profile.name || known.name, photoKey: profile.photoKey ?? null, location: profile.location, designation: profile.designation, department: profile.department, territory: profile.territory, phone: profile.phone, about: profile.about, bio: profile.bio };
      useAppStore.getState().set({ account: next });
      await Session.setAccount(next);
    }).catch(() => undefined);
    return () => { current = false; };
  }, []));

  const signOut = async () => {
    if (state.attendanceCheckedIn) {
      setError("Check out first, then sign out. That way your work is recorded correctly.");
      return;
    }
    setSigningOut(true);
    const cleanup = stopTrackingForLogout();
    state.resetAuth();
    void cleanup.catch(() => undefined).then(() => logout()).catch(() => undefined);
  };

  const work = [account?.designation, account?.location].filter(Boolean).join(", ") || account?.department || "Harrington";
  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.top}><Text accessibilityRole="header" style={styles.title}>Profile</Text></View>
        <Pressable accessibilityHint="Opens your personal details" accessibilityRole="button" onPress={() => navigation.navigate("ProfileDetails")} style={({ pressed }) => [styles.person, pressed && styles.pressed]}>
          <Avatar name={account?.name ?? ""} photoKey={account?.photoKey} size={72} />
          <View style={styles.copy}>
            <Text numberOfLines={2} style={styles.name}>{account?.name}</Text>
            <Text numberOfLines={2} style={styles.work}>{work}</Text>
          </View>
        </Pressable>

        <Row icon="user" onPress={() => navigation.navigate("ProfileDetails")} title="Personal details" />
        <Row icon="sun" onPress={() => navigation.navigate("Appearance")} title="Appearance" value={MODES.find((item) => item.mode === mode)?.label} />
        <Row icon="bell" onPress={() => navigation.navigate("Notifications")} title="Notifications" value={alerts === null ? null : alerts ? "On" : "Off"} />
        <Row icon="map-pin" onPress={() => navigation.navigate("BackgroundLocation")} title="Background location" value={check ? ready ? "Working" : "Needs a setting" : null} />
        <Row icon="download" onPress={() => navigation.navigate("AppVersion")} title="App version" value={offer ? `Install ${offer.version}` : ENV.APP_VERSION} />
        <Row busy={signingOut} danger icon="log-out" last onPress={() => void signOut()} title="Sign out" />
        {error ? <Notice tone="error">{error}</Notice> : null}
        <DevelopmentCredit />
      </ScrollView>
      <FieldBottomNav current="Profile" />
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  safe: { backgroundColor: c.bg, flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 20 },
  top: { height: 60, justifyContent: "center" },
  title: { color: c.text, fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4 },
  person: { alignItems: "center", flexDirection: "row", gap: 16, paddingBottom: 20, paddingTop: 8 },
  copy: { flex: 1 },
  name: { color: c.text, fontFamily: fonts.semibold, fontSize: 19 },
  work: { color: c.muted, fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  pressed: { opacity: 0.6 },
}));
