"use client";

import { AlertTriangle, CheckCircle2, CloudDownload, RefreshCw, ShieldCheck, Smartphone, Wifi, WifiOff } from "lucide-react";
import type { FormEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import type { ModuleProps } from "./contracts";
import { dateTime, DetailDrawer, DetailGrid, StatusBadge, useDeferredLoad } from "./shared";

type Policy = {
  minimumBuild: number;
  currentAppVersion: string;
  currentRuntimeVersion: string;
  latestUpdateId: string | null;
  androidApkUrl: string | null;
  enforcement: "WARN" | "REQUIRE_UPDATE";
};

type Device = {
  id: string;
  employeeId: string;
  deviceId: string;
  platform: string;
  appVersion: string;
  buildNumber?: number | null;
  runtimeVersion?: string | null;
  updateId?: string | null;
  updateChannel?: string | null;
  embeddedBundle?: boolean | null;
  manufacturer?: string | null;
  modelName?: string | null;
  osVersion?: string | null;
  foregroundPermission: boolean;
  backgroundPermission: boolean;
  locationServicesEnabled: boolean;
  notificationsEnabled?: boolean | null;
  serviceRunning?: boolean | null;
  batteryOptimizationExempt?: boolean | null;
  backgroundRestricted?: boolean | null;
  queueDepth?: number;
  oldestQueuedAt?: string | null;
  lastSequenceNumber?: number | null;
  lastAcknowledgedSequence?: number | null;
  missingSequenceCount?: number;
  recoveryArchiveDepth?: number;
  networkType?: string;
  networkConnected?: boolean | null;
  internetReachable?: boolean | null;
  connectionExpensive?: boolean | null;
  cellularGeneration?: string | null;
  lastSeenAt: string;
  lastHealthAt?: string | null;
  lastSyncState?: string | null;
  lastSyncReason?: string | null;
  employee?: { name: string; employeeId: string; email: string; designation?: string; department?: string } | null;
  checkedIn: boolean;
  online: boolean;
  pushRegistered: boolean;
  release: { compliant: boolean; nativeUpdateRequired: boolean; otaPending: boolean; otaCurrent: boolean; action: "INSTALL_APK" | "APPLY_OTA" | "CURRENT" };
};

type Summary = { total: number; online: number; checkedIn: number; current: number; otaPending: number; nativeUpdateRequired: number; attention: number };

export function DeviceReleaseCenter({ api, notify }: Pick<ModuleProps, "api" | "notify">) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [summary, setSummary] = useState<Summary>({ total: 0, online: 0, checkedIn: 0, current: 0, otaPending: 0, nativeUpdateRequired: 0, attention: 0 });
  const [selected, setSelected] = useState<Device | null>(null);
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState<"ALL" | "CURRENT" | "OTA" | "APK" | "ATTENTION">("ALL");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { response, data } = await api("/api/admin-devices");
    setLoading(false);
    if (!response.ok) return notify("error", String(data.error || "Could not load device control."));
    setDevices((data.devices as Device[]) || []);
    setPolicy((data.policy as Policy) || null);
    setSummary((data.summary as Summary) || { total: 0, online: 0, checkedIn: 0, current: 0, otaPending: 0, nativeUpdateRequired: 0, attention: 0 });
  }, [api, notify]);
  useDeferredLoad(load);

  const visible = useMemo(() => devices.filter((device) => {
    if (filter === "CURRENT") return device.release.compliant;
    if (filter === "OTA") return device.release.otaPending;
    if (filter === "APK") return device.release.nativeUpdateRequired;
    if (filter === "ATTENTION") return !device.online || !device.foregroundPermission || !device.backgroundPermission || !device.locationServicesEnabled || device.backgroundRestricted === true;
    return true;
  }), [devices, filter]);

  const savePolicy = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const { response, data } = await api("/api/admin-devices", {
      method: "PATCH",
      body: JSON.stringify({
        minimumBuild: Number(values.minimumBuild),
        currentAppVersion: values.currentAppVersion,
        currentRuntimeVersion: values.currentRuntimeVersion,
        latestUpdateId: values.latestUpdateId,
        androidApkUrl: values.androidApkUrl,
        enforcement: values.enforcement,
      }),
    });
    if (!response.ok) return notify("error", String(data.error || "Could not update mobile release policy."));
    notify("success", "Mobile release policy updated.");
    setEditing(false);
    await load();
  };

  return <section className="enterprise-panel span-two device-release-center">
    <div className="panel-title-row">
      <div><h3>Device & release control</h3><p>Installed builds, OTA adoption, company-device readiness, and controlled Android upgrades.</p></div>
      <div className="device-release-actions"><button className="secondary-button" onClick={() => void load()}><RefreshCw size={15} />Refresh</button>{policy && <button className="primary-button" onClick={() => setEditing(true)}>Release policy</button>}</div>
    </div>
    <div className="device-release-summary">
      <button onClick={() => setFilter("ALL")}><Smartphone size={17} /><span><b>{summary.total}</b>Total</span></button>
      <button onClick={() => setFilter("CURRENT")}><CheckCircle2 size={17} /><span><b>{summary.current}</b>Current</span></button>
      <button onClick={() => setFilter("OTA")}><CloudDownload size={17} /><span><b>{summary.otaPending}</b>OTA pending</span></button>
      <button onClick={() => setFilter("APK")}><AlertTriangle size={17} /><span><b>{summary.nativeUpdateRequired}</b>APK required</span></button>
      <button onClick={() => setFilter("ATTENTION")}><ShieldCheck size={17} /><span><b>{summary.attention}</b>Attention</span></button>
    </div>
    {policy && <div className="device-release-policy-line"><span>Supported build <b>{policy.minimumBuild}+</b></span><span>App <b>{policy.currentAppVersion}</b></span><span>Runtime <b>{policy.currentRuntimeVersion}</b></span><span>Mode <b>{policy.enforcement === "REQUIRE_UPDATE" ? "Required" : "Monitor"}</b></span></div>}
    <div className="device-release-table-wrap">
      <table className="device-release-table">
        <caption>Registered Harrington Field devices and release compliance</caption>
        <thead><tr><th scope="col">Employee / device</th><th scope="col">Release</th><th scope="col">Delivery</th><th scope="col">Access</th><th scope="col">Last online</th></tr></thead>
        <tbody>{visible.map((device) => <tr key={device.id} onClick={() => setSelected(device)}>
          <td><strong>{device.employee?.name || "Unassigned device"}</strong><small>{device.employee?.employeeId || device.employeeId} · {[device.manufacturer, device.modelName].filter(Boolean).join(" ") || device.platform}</small></td>
          <td><StatusBadge value={device.release.nativeUpdateRequired ? "APK REQUIRED" : device.release.otaPending ? "OTA PENDING" : "CURRENT"} /><small>App {device.appVersion || "—"} · build {device.buildNumber ?? "—"}</small></td>
          <td>{device.online ? <span className="device-online"><Wifi size={14} />Online</span> : <span className="device-offline"><WifiOff size={14} />Offline</span>}<small>{device.networkType === "cellular" ? `Mobile data${device.cellularGeneration ? ` · ${device.cellularGeneration.toUpperCase()}` : ""}` : device.networkType === "wifi" ? "Wi-Fi" : device.networkType && device.networkType !== "unknown" ? device.networkType : device.lastSyncState || "Awaiting evidence"}{device.queueDepth ? ` · ${device.queueDepth} queued` : ""}</small></td>
          <td><span>{device.foregroundPermission && device.backgroundPermission && device.locationServicesEnabled ? "Ready" : "Needs attention"}</span><small>{device.checkedIn ? "Checked in" : "Checked out"} · {device.notificationsEnabled === false ? "notifications blocked" : `push ${device.pushRegistered ? "ready" : "not registered"}`}</small></td>
          <td><span>{dateTime(device.lastSeenAt)}</span><small>{device.runtimeVersion ? `Runtime ${device.runtimeVersion}` : "Runtime not reported"}</small></td>
        </tr>)}</tbody>
      </table>
      {!loading && !visible.length && <p className="field-roster-empty">No devices match this filter.</p>}
      {loading && <p className="field-roster-empty">Loading registered devices…</p>}
    </div>

    {selected && <DetailDrawer title={selected.employee?.name || "Registered device"} subtitle={`${selected.employee?.employeeId || selected.employeeId} · ${selected.deviceId}`} onClose={() => setSelected(null)}>
      <DetailGrid rows={[
        ["Device", [selected.manufacturer, selected.modelName].filter(Boolean).join(" ") || selected.platform],
        ["Android / OS", selected.osVersion || "Not reported"],
        ["Installed release", `${selected.appVersion || "Unknown"} · build ${selected.buildNumber ?? "unknown"}`],
        ["Expo runtime", selected.runtimeVersion || "Not reported"],
        ["OTA update", selected.updateId || (selected.embeddedBundle ? "Embedded bundle" : "Not reported")],
        ["Channel", selected.updateChannel || "Not reported"],
        ["Compliance", selected.release.nativeUpdateRequired ? "Signed APK update required" : selected.release.otaPending ? "Compatible OTA pending" : "Current"],
        ["Last online", dateTime(selected.lastSeenAt)],
        ["Sync", selected.lastSyncReason || selected.lastSyncState || "Awaiting evidence"],
        ["Connection", selected.networkType === "cellular" ? `Mobile data${selected.cellularGeneration ? ` · ${selected.cellularGeneration.toUpperCase()}` : ""}` : selected.networkType === "wifi" ? "Wi-Fi" : selected.networkType || "Not reported"],
        ["Internet check", selected.internetReachable === true ? "Reachable" : selected.internetReachable === false ? "Not reachable" : "Not confirmed"],
        ["Data policy", selected.connectionExpensive === true ? "Metered / data saver may apply" : "Standard connection"],
        ["Permissions", selected.foregroundPermission && selected.backgroundPermission && selected.locationServicesEnabled ? "Required access ready" : "Needs attention"],
        ["Notifications", selected.notificationsEnabled === false ? "Blocked on the phone" : selected.notificationsEnabled ? "Allowed" : "Not reported (needs app 1.5.5)"],
        ["Background", selected.backgroundRestricted ? "Restricted" : selected.batteryOptimizationExempt === false ? "Battery optimization active" : selected.serviceRunning ? "Work service running" : "Not confirmed"],
        ["Offline queue", `${selected.queueDepth ?? 0} pending update(s)${selected.oldestQueuedAt ? ` · oldest ${dateTime(selected.oldestQueuedAt)}` : ""}`],
        ["Delivery sequence", `captured ${selected.lastSequenceNumber ?? "—"} · acknowledged ${selected.lastAcknowledgedSequence ?? "—"}`],
        ["Recovery evidence", `${selected.missingSequenceCount ?? 0} missing · ${selected.recoveryArchiveDepth ?? 0} retained for automatic resend`],
      ]} />
      {selected.release.nativeUpdateRequired && policy?.androidApkUrl && <div className="detail-actions"><a className="primary-button" href={policy.androidApkUrl} rel="noreferrer" target="_blank"><CloudDownload size={15} />Open signed APK</a></div>}
    </DetailDrawer>}

    {editing && policy && <DetailDrawer title="Mobile release policy" subtitle="Monitor first. Require an update only after a company-signed HTTPS APK is available." onClose={() => setEditing(false)}>
      <form className="enterprise-form" onSubmit={savePolicy}>
        <div className="form-two"><label>Minimum supported build<input name="minimumBuild" type="number" min="1" defaultValue={policy.minimumBuild} required /></label><label>Enforcement<select name="enforcement" defaultValue={policy.enforcement}><option value="WARN">Monitor and warn</option><option value="REQUIRE_UPDATE">Require signed APK update</option></select></label></div>
        <div className="form-two"><label>Current app version<input name="currentAppVersion" defaultValue={policy.currentAppVersion} required /></label><label>Current Expo runtime<input name="currentRuntimeVersion" defaultValue={policy.currentRuntimeVersion} required /></label></div>
        <label>Latest production OTA ID<input name="latestUpdateId" defaultValue={policy.latestUpdateId || ""} placeholder="Expo update UUID" /></label>
        <label>Company-signed Android APK URL<input name="androidApkUrl" type="url" defaultValue={policy.androidApkUrl || ""} placeholder="https://…/harrington-field.apk" /></label>
        <p className="form-guidance">Required mode is rejected until a secure APK URL is configured. Compatible builds continue updating silently through Expo OTA.</p>
        <button className="primary-button" type="submit">Save release policy</button>
      </form>
    </DetailDrawer>}
  </section>;
}
