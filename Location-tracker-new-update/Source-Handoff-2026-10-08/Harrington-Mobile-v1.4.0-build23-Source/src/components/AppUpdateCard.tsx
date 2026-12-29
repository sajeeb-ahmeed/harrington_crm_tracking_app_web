import { useEffect, useRef, useState } from "react";
import { AppState, Linking } from "react-native";
import { useAppStore } from "../state/store";
import { downloadUpdate, hasNativeUpdater, installUpdate, refreshUpdateStatus, useAppUpdate } from "../updates/appUpdate";
import { Notice } from "./ui";

/** Offers a newer app version. `required` is the full-screen gate for a refused version. */
export function AppUpdateCard({ required = false }: { required?: boolean }) {
  return hasNativeUpdater() ? <AutomaticUpdateCard required={required} /> : <BrowserUpdateCard required={required} />;
}

/** Builds before 1.5.3 cannot install an update themselves: one last time through the browser. */
function BrowserUpdateCard({ required }: { required: boolean }) {
  const offer = useAppUpdate((state) => state.offer);
  const checkedIn = useAppStore((state) => state.attendanceCheckedIn);
  if (!offer) return null;
  const blocked = checkedIn && !required;
  return (
    <Notice actions={blocked ? undefined : [{ label: "Download update", onPress: () => void Linking.openURL(offer.url) }]} icon="download" title={`New version ${offer.version}`}>
      {blocked
        ? "A new version is ready. It will not interrupt your work: update after you check out."
        : "Download it, open the file and tap Install. Do not remove the old app; you stay signed in. After this, updates arrive by themselves."}
    </Notice>
  );
}

function AutomaticUpdateCard({ required }: { required: boolean }) {
  const offer = useAppUpdate((state) => state.offer);
  const status = useAppUpdate((state) => state.status);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const awaitingPermission = useRef(false);

  const install = async () => {
    const result = await installUpdate(required);
    awaitingPermission.current = result === "PERMISSION";
  };
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try { await work(); } catch { setNotice("The update could not continue. Please try again."); } finally { setBusy(false); }
  };

  useEffect(() => {
    if (!offer) return;
    void refreshUpdateStatus();
    const timer = setInterval(() => { if (AppState.currentState === "active") void refreshUpdateStatus(); }, 3_000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      void refreshUpdateStatus().then((latest) => {
        // Back from "Install unknown apps": carry on with the tap already made.
        if (!awaitingPermission.current) return;
        awaitingPermission.current = false;
        if (latest?.canInstall) void run(install);
      });
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [offer, required]);

  if (!offer || !status) return null;
  const blocked = status.checkedIn && !required;
  const error = notice ?? status.error;
  const ready = status.state === "READY";
  const body = ready
    ? blocked
      ? "Downloaded. It will not interrupt your work: install it after you check out."
      : status.canInstall
        ? "Downloaded and ready. The app closes for a few seconds while it updates; you stay signed in."
        : "Downloaded. The first time, your phone asks you to allow updates from Harrington Field: turn the switch on, then come back."
    : status.state === "DOWNLOADING"
      ? `Downloading… ${status.progress}%. You can keep working.`
      : status.state === "FAILED"
        ? "The download did not finish. Check your connection and try again."
        : "It downloads by itself on Wi-Fi. You can also download it now with mobile data (about 35 MB).";
  const action = ready
    ? blocked ? null : { label: "Install update", press: install }
    : status.state === "DOWNLOADING" ? null
      : { label: status.state === "FAILED" ? "Try again" : "Download now", press: () => downloadUpdate(true) };

  const actions = [
    ...(action ? [{ label: action.label, disabled: busy, onPress: () => void run(action.press) }] : []),
    ...(error || status.state === "FAILED" ? [{ label: "Download in the browser instead", onPress: () => void Linking.openURL(offer.url) }] : []),
  ];
  return <Notice actions={actions} icon="download" title={`New version ${offer.version}`} tone={error ? "error" : "info"}>{error ? `${body}\n${error}` : body}</Notice>;
}
