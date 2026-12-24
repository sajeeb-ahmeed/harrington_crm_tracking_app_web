import { useCallback, useRef, useState, type ComponentProps } from "react";
import Feather from "@expo/vector-icons/Feather";
import { useFocusEffect } from "@react-navigation/native";
import { Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { SafeAreaView } from "react-native-safe-area-context";
import { logout } from "../api/auth";
import { ApiError, apiJson, userFacingError } from "../api/client";
import { prepareImageForUpload, uploadNativeBinaryFileJson, type NativeUploadFile } from "../api/uploads";
import { Session } from "../auth/session";
import { AppVersionCard } from "../components/AppVersionCard";
import { AuthenticatedImage } from "../components/AuthenticatedImage";
import { BrandHeader, Card, DevelopmentCredit, FieldRow, Notice, PrimaryButton, Screen, colors, sharedStyles } from "../components/ui";
import { FieldBottomNav } from "../components/FieldBottomNav";
import { useAppStore } from "../state/store";
import { stopTrackingForLogout } from "../tracking/service";
import type { Account } from "../types/contracts";
import { fonts } from "../theme/typography";
import { OfflineQueue } from "../sync/offlineQueue";

type ProfileDetails = {
  id: string;
  employeeId: string;
  email: string;
  name: string;
  role: string;
  phone: string;
  location: string;
  territory: string;
  designation: string;
  department: string;
  about: string;
  bio: string;
  photoKey: string | null;
  status: string;
};

type Draft = Pick<ProfileDetails, "name" | "phone" | "location" | "territory" | "designation" | "department" | "about" | "bio">;
const draftKeys: Array<keyof Draft> = ["name", "phone", "location", "territory", "designation", "department", "about", "bio"];

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "HF";

const profileFromAccount = (account: Account): ProfileDetails => ({
  id: account.id,
  employeeId: account.employeeId || "Not assigned",
  email: account.email,
  name: account.name,
  role: account.role,
  phone: account.phone || "",
  location: account.location || "",
  territory: account.territory || "",
  designation: account.designation || "",
  department: account.department || "",
  about: account.about || "",
  bio: account.bio || "",
  photoKey: account.photoKey || null,
  status: "ACTIVE",
});

const draftFromProfile = (profile: ProfileDetails): Draft => ({
  name: profile.name,
  phone: profile.phone,
  location: profile.location,
  territory: profile.territory,
  designation: profile.designation,
  department: profile.department,
  about: profile.about,
  bio: profile.bio,
});

export function ProfileScreen() {
  const state = useAppStore();
  const [profile, setProfile] = useState<ProfileDetails | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pickedPhoto, setPickedPhoto] = useState<NativeUploadFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  const [savePhase, setSavePhase] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [offlineProfile, setOfflineProfile] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);

  const loadProfile = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    setError("");
    try {
      const { profile: loaded } = await apiJson<{ profile: ProfileDetails }>("/api/profile");
      setProfile(loaded);
      setDraft(draftFromProfile(loaded));
      setPhotoFailed(false);
      setOfflineProfile(false);
    } catch (reason) {
      const cachedAccount = useAppStore.getState().account;
      if (cachedAccount) {
        const cachedProfile = profileFromAccount(cachedAccount);
        setProfile(cachedProfile);
        setDraft(draftFromProfile(cachedProfile));
        setOfflineProfile(true);
        setError("Showing your saved profile. Connect to Harrington before saving changes.");
      } else {
        setError(reason instanceof Error ? reason.message : "Could not load your profile.");
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void loadProfile(true);
    return undefined;
  }, [loadProfile]));

  const update = <Key extends keyof Draft>(key: Key, value: Draft[Key]) => {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  };

  const choosePhoto = async () => {
    setError("");
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 1 });
    if (result.canceled || !result.assets[0]) return;
    setPreparingPhoto(true);
    try {
      const prepared = await prepareImageForUpload(result.assets[0], {
        prefix: "profile",
        maxDimension: 1024,
        quality: 0.76,
      });
      setPickedPhoto(prepared);
      setPhotoFailed(false);
      setMessage("New profile photo is ready. Save your changes to upload it.");
    } catch (reason) {
      setError("The selected photo could not be prepared. Please choose another image.");
    } finally {
      setPreparingPhoto(false);
    }
  };

  const storeProfile = async (next: ProfileDetails) => {
    const account: Account = {
      id: next.id,
      employeeId: next.employeeId,
      email: next.email,
      name: next.name,
      role: next.role,
      photoKey: next.photoKey,
      phone: next.phone,
      location: next.location,
      territory: next.territory,
      designation: next.designation,
      department: next.department,
      about: next.about,
      bio: next.bio,
    };
    await Session.setAccount(account);
    state.set({ account });
    setProfile(next);
    setDraft(draftFromProfile(next));
    setOfflineProfile(false);
  };

  const save = async () => {
    if (!profile || !draft || saveInFlight.current) return;
    if (!draft.name.trim()) { setError("Full name is required."); return; }
    saveInFlight.current = true;
    setSaving(true);
    setMessage("");
    setError("");
    const profilePatch = Object.fromEntries(
      draftKeys.filter((key) => draft[key] !== profile[key]).map((key) => [key, draft[key]]),
    ) as Partial<Draft>;
    try {
      let updated = profile;
      if (Object.keys(profilePatch).length) {
        setSavePhase("Saving profile details…");
        ({ profile: updated } = await apiJson<{ profile: ProfileDetails }>("/api/profile", {
          method: "PATCH",
          body: JSON.stringify(profilePatch),
        }));
      }
      await storeProfile(updated);
      let photoKey = updated.photoKey;
      if (pickedPhoto) {
        setSavePhase("Uploading profile photo…");
        let payload: { key: string };
        try {
          payload = await uploadNativeBinaryFileJson<{ key: string }>("/api/photos", pickedPhoto, { userId: profile.id });
        } catch (reason) {
          setMessage("Your profile details were saved successfully.");
          const uploadMessage = reason instanceof ApiError
            ? reason.message
            : "The photo could not be uploaded.";
          setError(`${uploadMessage} Your selected photo is still ready—tap Save again to retry it.`);
          return;
        }
        photoKey = payload.key;
      }
      setSavePhase("Verifying saved changes…");
      const fallback = { ...updated, photoKey };
      const verified = await apiJson<{ profile: ProfileDetails }>("/api/profile")
        .then((result) => result.profile)
        .catch(() => fallback);
      await storeProfile(verified);
      setPickedPhoto(null);
      setPhotoFailed(false);
      setMessage("Your profile and photo are saved and available across Harrington.");
    } catch (reason) {
      const retryable = !(reason instanceof ApiError) || reason.status >= 500 || reason.status === 408 || reason.status === 429;
      if (retryable && profile && draft && Object.keys(profilePatch).length) {
        OfflineQueue.enqueue({
          id: `profile:${profile.id}`,
          kind: "PROFILE_UPDATE",
          path: "/api/profile",
          method: "PATCH",
          body: profilePatch,
        });
        const localProfile = { ...profile, ...draft };
        await storeProfile(localProfile);
        state.set({ mutationQueueCount: OfflineQueue.count() });
        setOfflineProfile(true);
        setMessage("Your profile changes are saved on this device and will sync automatically.");
        if (pickedPhoto) setError("Profile details are queued. Keep the selected photo and tap Save when connected to upload it.");
      } else {
        setError(userFacingError(reason, "Your profile could not be updated. Please try again."));
      }
    } finally {
      saveInFlight.current = false;
      setSavePhase("");
      setSaving(false);
    }
  };

  const signOut = async () => {
    if (state.attendanceCheckedIn) {
      setError("Check out before signing out so your working session is recorded correctly.");
      return;
    }
    setSigningOut(true);
    const cleanup = stopTrackingForLogout();
    state.resetAuth();
    void cleanup.catch(() => undefined).then(() => logout()).catch(() => undefined);
  };

  if (loading) return <Screen><BrandHeader eyebrow="MY PROFILE" /><Text style={styles.loading}>Loading your private profile…</Text></Screen>;
  if (!profile || !draft) return <Screen><BrandHeader eyebrow="MY PROFILE" /><Notice tone="error">{error || "Your profile is unavailable."}</Notice></Screen>;

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.shell}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} tintColor="#D8B26A" onRefresh={() => { setRefreshing(true); void loadProfile(); }} />}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandPlate}>
            <Image accessibilityLabel="Harrington" resizeMode="contain" source={require("../../assets/harrington-wordmark.png")} style={styles.wordmark} />
            <Text style={styles.brandEyebrow}>MY PROFILE</Text>
          </View>

          <View style={styles.hero}>
            <View style={styles.cover}>
              <Image
                accessibilityElementsHidden
                source={require("../../assets/harrington-mark.png")}
                style={styles.coverMark}
              />
              <Text style={styles.coverLabel}>HARRINGTON FIELD OPERATIONS</Text>
            </View>
            <View style={styles.avatarWrap}>
              <Text style={styles.avatarText}>{initials(draft.name)}</Text>
              {pickedPhoto ? <Image accessibilityLabel={`${draft.name} profile photo`} source={{ uri: pickedPhoto.uri }} style={styles.avatarImage} /> : profile.photoKey && !photoFailed ? <AuthenticatedImage accessibilityLabel={`${draft.name} profile photo`} cacheKey={profile.photoKey} onLoadError={() => setPhotoFailed(true)} path={`/api/photos?key=${encodeURIComponent(profile.photoKey)}`} style={styles.avatarImage} /> : null}
            </View>
            <Text style={styles.name}>{draft.name}</Text>
            <Text style={styles.role}>{draft.designation || profile.role.replaceAll("_", " ")}</Text>
            <Text style={styles.team}>{draft.department || "Harrington Field Operations"}</Text>
            <View style={styles.profileStatus}>
              <View style={styles.profileStatusDot} />
              <Text style={styles.profileStatusText}>ACTIVE COMPANY PROFILE</Text>
            </View>
            <Pressable accessibilityRole="button" disabled={preparingPhoto || saving} onPress={() => void choosePhoto()} style={[styles.photoButton, (preparingPhoto || saving) && styles.disabled]}>
              <Feather color="#D8B26A" name="camera" size={15} />
              <Text style={styles.photoButtonText}>{preparingPhoto ? "Preparing photo…" : pickedPhoto ? "Choose a different photo" : "Change profile photo"}</Text>
            </Pressable>
          </View>

          <Card title="Account identity">
            <FieldRow label="Employee ID" value={profile.employeeId} />
            <FieldRow label="Work email" value={profile.email} />
            <FieldRow label="Access role" value={profile.role.replaceAll("_", " ")} last />
          </Card>

          <AppVersionCard />

          <Card title="Personal details">
            <ProfileField label="Full name" value={draft.name} onChangeText={(value) => update("name", value)} />
            <ProfileField keyboardType="phone-pad" label="Mobile number" value={draft.phone} onChangeText={(value) => update("phone", value)} />
            <ProfileField label="Office / base" value={draft.location} onChangeText={(value) => update("location", value)} />
            <ProfileField label="Territory" value={draft.territory} onChangeText={(value) => update("territory", value)} />
          </Card>

          <Card title="Professional profile">
            <ProfileField label="Designation" value={draft.designation} onChangeText={(value) => update("designation", value)} />
            <ProfileField label="Department" value={draft.department} onChangeText={(value) => update("department", value)} />
            <ProfileField label="About me" maxLength={240} multiline value={draft.about} onChangeText={(value) => update("about", value)} />
            <ProfileField label="Professional bio" maxLength={1000} multiline value={draft.bio} onChangeText={(value) => update("bio", value)} />
          </Card>

          {message ? <Notice tone="success">{message}</Notice> : null}
          {error ? <Notice tone={offlineProfile ? "warning" : "error"}>{error}</Notice> : null}
          <PrimaryButton disabled={preparingPhoto} label={savePhase || "Save profile changes"} loading={saving} onPress={() => void save()} />
          <PrimaryButton label={signingOut ? "Signing out…" : "Sign out"} disabled={saving || signingOut} onPress={() => void signOut()} tone="secondary" />
          <Text style={styles.privacy}>Only you can edit this profile from the field app. Employee ID, work email, role, and manager-controlled access remain read-only.</Text>
          <DevelopmentCredit />
        </ScrollView>
        <FieldBottomNav current="Profile" />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function ProfileField({ label, multiline = false, ...props }: { label: string; multiline?: boolean } & ComponentProps<typeof TextInput>) {
  return <View style={styles.field}><Text style={sharedStyles.label}>{label}</Text><TextInput {...props} multiline={multiline} style={[sharedStyles.input, multiline && styles.multiline]} textAlignVertical={multiline ? "top" : "center"} /></View>;
}

const styles = StyleSheet.create({
  safe: { backgroundColor: "#07120F", flex: 1 },
  shell: { flex: 1 },
  content: { flexGrow: 1, gap: 14, padding: 18, paddingBottom: 34 },
  brandPlate: { alignSelf: "flex-start", marginBottom: 4, paddingTop: 6 },
  wordmark: { height: 36, tintColor: "#F4F1E9", width: 190 },
  brandEyebrow: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.8, marginLeft: 1, marginTop: 3 },
  loading: { color: colors.muted, fontFamily: fonts.medium, paddingVertical: 40, textAlign: "center" },
  hero: { alignItems: "center", backgroundColor: colors.white, borderColor: colors.line, borderRadius: 18, borderWidth: 1, overflow: "hidden", paddingBottom: 20 },
  cover: { alignItems: "center", backgroundColor: colors.deepGreen, height: 104, justifyContent: "flex-start", overflow: "hidden", position: "absolute", top: 0, width: "100%" },
  coverMark: { height: 144, opacity: 0.08, position: "absolute", right: -16, top: -12, width: 130 },
  coverLabel: { color: "#C2D9CF", fontFamily: fonts.bold, fontSize: 10, letterSpacing: 1.4, marginTop: 20 },
  avatarWrap: { alignItems: "center", backgroundColor: colors.green, borderColor: colors.white, borderRadius: 50, borderWidth: 5, height: 100, justifyContent: "center", marginTop: 50, overflow: "hidden", width: 100 },
  avatarText: { color: colors.white, fontFamily: fonts.semibold, fontSize: 22 },
  avatarImage: { bottom: 0, height: "100%", left: 0, position: "absolute", right: 0, top: 0, width: "100%" },
  name: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.2, marginTop: 10 },
  role: { color: colors.green, fontFamily: fonts.bold, fontSize: 12, marginTop: 4 },
  team: { color: colors.muted, fontFamily: fonts.regular, fontSize: 11, marginTop: 3 },
  profileStatus: { alignItems: "center", backgroundColor: colors.paleGreen, borderRadius: 999, flexDirection: "row", gap: 7, marginTop: 12, paddingHorizontal: 11, paddingVertical: 7 },
  profileStatusDot: { backgroundColor: colors.green, borderRadius: 4, height: 7, width: 7 },
  profileStatusText: { color: colors.navy, fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.8 },
  photoButton: { alignItems: "center", backgroundColor: "#07120F", borderColor: "rgba(216,178,106,0.45)", borderRadius: 999, borderWidth: 1, flexDirection: "row", gap: 8, marginTop: 12, paddingHorizontal: 16, paddingVertical: 10 },
  photoButtonText: { color: "#D8B26A", fontFamily: fonts.bold, fontSize: 11 },
  disabled: { opacity: 0.55 },
  field: { marginTop: 14 },
  multiline: { minHeight: 112, paddingTop: 14 },
  privacy: { color: colors.muted, fontFamily: fonts.regular, fontSize: 11, lineHeight: 19, paddingHorizontal: 8, textAlign: "center" },
});
