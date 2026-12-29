import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Image, RefreshControl, View } from "react-native";
import { ApiError, apiJson, userFacingError } from "../api/client";
import { prepareImageForUpload, uploadNativeBinaryFileJson, type NativeUploadFile } from "../api/uploads";
import { Session } from "../auth/session";
import { Avatar } from "../chat/components/Avatar";
import { Field, Notice, Page, PrimaryButton, Row, SectionTitle, TextButton } from "../components/ui";
import type { RootStackParamList } from "../navigation";
import { useAppStore } from "../state/store";
import { OfflineQueue } from "../sync/offlineQueue";
import { makeStyles, useTheme } from "../theme";
import type { Account } from "../types/contracts";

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

export function ProfileDetailsScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "ProfileDetails">) {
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
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [offlineProfile, setOfflineProfile] = useState(false);
  const c = useTheme();
  const styles = useStyles();

  const loadProfile = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    setError("");
    try {
      const { profile: loaded } = await apiJson<{ profile: ProfileDetails }>("/api/profile");
      setProfile(loaded);
      setDraft(draftFromProfile(loaded));
      setOfflineProfile(false);
    } catch (reason) {
      const cachedAccount = useAppStore.getState().account;
      if (cachedAccount) {
        const cachedProfile = profileFromAccount(cachedAccount);
        setProfile(cachedProfile);
        setDraft(draftFromProfile(cachedProfile));
        setOfflineProfile(true);
        setError("No internet. This is your saved profile.");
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
      setMessage("New photo chosen. Tap Save changes to use it.");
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
          setMessage("Your details are saved.");
          const uploadMessage = reason instanceof ApiError
            ? reason.message
            : "The photo could not be uploaded.";
          setError(`${uploadMessage} Your photo is still chosen, tap Save again to retry it.`);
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
      setMessage("Saved. Your colleagues see the change.");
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
        setMessage("Saved on this phone. It is sent when the internet is back.");
        if (pickedPhoto) setError("The photo is not sent yet. Tap Save changes again when you have internet.");
      } else {
        setError(userFacingError(reason, "Your profile could not be updated. Please try again."));
      }
    } finally {
      saveInFlight.current = false;
      setSavePhase("");
      setSaving(false);
    }
  };

  if (!profile || !draft) {
    return <Page onBack={() => navigation.goBack()} title="Personal details">{loading ? <ActivityIndicator color={c.ink} style={styles.loading} /> : <Notice actions={[{ label: "Try again", onPress: () => void loadProfile(true) }]} tone="error">{error || "Your profile could not be loaded."}</Notice>}</Page>;
  }

  return (
    <Page
      footer={<PrimaryButton disabled={preparingPhoto} label={savePhase || "Save changes"} loading={saving} onPress={() => void save()} />}
      onBack={() => navigation.goBack()}
      refreshControl={<RefreshControl colors={[c.ink]} onRefresh={() => { setRefreshing(true); void loadProfile(); }} progressBackgroundColor={c.raised} refreshing={refreshing} />}
      title="Personal details"
    >
      <View style={styles.photoRow}>
        <View>
          <Avatar name={draft.name} photoKey={pickedPhoto ? null : profile.photoKey} size={72} />
          {pickedPhoto ? <Image accessibilityLabel="New profile photo" source={{ uri: pickedPhoto.uri }} style={styles.picked} /> : null}
        </View>
        <TextButton disabled={preparingPhoto || saving} label={preparingPhoto ? "Preparing photo…" : pickedPhoto ? "Choose another photo" : "Change photo"} onPress={() => void choosePhoto()} />
      </View>
      {message ? <View style={styles.notice}><Notice tone="success">{message}</Notice></View> : null}
      {error ? <View style={styles.notice}><Notice icon={offlineProfile ? "wifi-off" : undefined} tone={offlineProfile ? "info" : "error"}>{error}</Notice></View> : null}

      <Field label="Full name" onChangeText={(value) => update("name", value)} value={draft.name} />
      <Field keyboardType="phone-pad" label="Mobile number" onChangeText={(value) => update("phone", value)} value={draft.phone} />
      <Field label="Office" onChangeText={(value) => update("location", value)} value={draft.location} />
      <Field label="Territory" onChangeText={(value) => update("territory", value)} value={draft.territory} />
      <Field label="Designation" onChangeText={(value) => update("designation", value)} value={draft.designation} />
      <Field label="Department" onChangeText={(value) => update("department", value)} value={draft.department} />
      <Field label="About me" maxLength={240} multiline onChangeText={(value) => update("about", value)} value={draft.about} />
      <Field label="Professional bio" maxLength={1000} multiline onChangeText={(value) => update("bio", value)} value={draft.bio} />

      <SectionTitle>Set by the office</SectionTitle>
      <Row title="Employee ID" value={profile.employeeId} />
      <Row detail={profile.email} title="Work email" />
      <Row last title="Role" value={roleOf(profile.role)} />
    </Page>
  );
}

const roleOf = (role: string) => { const words = role.replaceAll("_", " ").toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };

const useStyles = makeStyles(() => ({
  loading: { marginTop: 90 },
  photoRow: { alignItems: "center", flexDirection: "row", gap: 18, marginBottom: 22 },
  picked: { borderRadius: 36, height: 72, left: 0, position: "absolute", top: 0, width: 72 },
  notice: { marginBottom: 16 },
}));
