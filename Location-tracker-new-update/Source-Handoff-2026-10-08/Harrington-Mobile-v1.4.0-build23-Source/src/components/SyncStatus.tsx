import Feather from "@expo/vector-icons/Feather";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAppStore } from "../state/store";
import { syncAppMutations } from "../sync/service";
import { fonts } from "../theme/typography";

export function SyncStatus({ compact = false }: { compact?: boolean }) {
  const pending = useAppStore((state) => state.mutationQueueCount);
  const syncing = useAppStore((state) => state.mutationSyncing);
  const error = useAppStore((state) => state.mutationSyncError);
  if (!pending && !syncing && !error) return null;
  const label = syncing ? "Syncing saved updates…" : pending ? `${pending} update${pending === 1 ? "" : "s"} saved on this device` : "Sync needs attention";
  return (
    <Pressable accessibilityRole="button" onPress={() => void syncAppMutations()} style={[styles.shell, compact && styles.compact]}>
      <View style={[styles.icon, error && styles.iconError]}><Feather color={error ? "#F1B6AE" : "#D8B26A"} name={syncing ? "refresh-cw" : pending ? "cloud" : "alert-circle"} size={14} /></View>
      <Text numberOfLines={1} style={[styles.text, error && styles.textError]}>{label}</Text>
      {!syncing ? <Feather color="#7E8D87" name="rotate-cw" size={13} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shell: { alignItems: "center", backgroundColor: "#12231D", borderColor: "rgba(216,178,106,0.20)", borderRadius: 12, borderWidth: 1, flexDirection: "row", gap: 8, marginHorizontal: 16, marginVertical: 8, minHeight: 42, paddingHorizontal: 11 },
  compact: { marginHorizontal: 24, marginTop: 12 },
  icon: { alignItems: "center", backgroundColor: "rgba(216,178,106,0.10)", borderRadius: 10, height: 24, justifyContent: "center", width: 24 },
  iconError: { backgroundColor: "rgba(172,65,54,0.15)" },
  text: { color: "#C1CBC6", flex: 1, fontFamily: fonts.medium, fontSize: 11 },
  textError: { color: "#F1B6AE" },
});
