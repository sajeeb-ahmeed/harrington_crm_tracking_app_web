import { useAppStore } from "../state/store";
import { syncAppMutations } from "../sync/service";
import { Notice } from "./ui";

export function SyncStatus() {
  const pending = useAppStore((state) => state.mutationQueueCount);
  const syncing = useAppStore((state) => state.mutationSyncing);
  const error = useAppStore((state) => state.mutationSyncError);
  if (!pending && !syncing && !error) return null;
  const label = syncing ? "Sending what was saved…" : pending ? `${pending} change${pending === 1 ? "" : "s"} saved on this phone, not sent yet.` : "Saved changes could not be sent.";
  return (
    <Notice actions={syncing ? undefined : [{ label: "Send now", onPress: () => void syncAppMutations() }]} icon={syncing ? "refresh-cw" : error ? "alert-circle" : "cloud"} tone={error ? "error" : "info"}>{label}</Notice>
  );
}
