"use client";

import { MapPin, Navigation, Plus, RefreshCw, Settings2, ShieldCheck, Trash2, UsersRound } from "lucide-react";
import type { FormEvent } from "react";
import { useCallback, useState } from "react";
import type { ModuleProps } from "./contracts";
import { dateTime, DetailDrawer, DetailGrid, has, PageShell, StatusBadge, useDeferredLoad } from "./shared";
import { DeviceReleaseCenter } from "./DeviceReleaseCenter";
import { SystemHealthCenter } from "./SystemHealthCenter";

type TrackingGeofence = { id: string; name: string; latitude: number; longitude: number; radiusMeters: number };
type TrackingConfig = {
  mode: "SHIFT_BOUNDED" | "WORK_HOURS_GEOFENCE";
  workHours: { start: string; end: string; days: number[]; timezone: string };
  geofences: TrackingGeofence[];
  intervalSeconds: number;
  minimumMovementMeters: number;
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function AdministrationWorkspace({ actor, api, notify }: ModuleProps) {
  type Role = { key: string; name: string; description: string; permissions: string[]; dataScope: "SELF" | "TEAM" | "ORGANIZATION"; active: boolean; isSystem: boolean };
  type Permission = { key: string; name: string; description: string; category: string };
  type Department = { id: string; key: string; name: string; description: string; status: string; managerUserId: string | null };
  type Setting = { key: string; category: string; value: unknown; description: string };
  type Manager = { id: string; name: string; employeeId: string; role: string; roleKey?: string; designation?: string };
  type Selection = { kind: "ROLE"; record: Role } | { kind: "DEPARTMENT"; record: Department } | { kind: "SETTING"; record: Setting };
  type Editor = { kind: "ROLE" | "DEPARTMENT" | "SETTING"; record?: Role | Department | Setting };

  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [settings, setSettings] = useState<Setting[]>([]);
  const [managers, setManagers] = useState<Manager[]>([]);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [tracking, setTracking] = useState<TrackingConfig | null>(null);
  const [trackingDraft, setTrackingDraft] = useState<TrackingConfig | null>(null);
  const [savingTracking, setSavingTracking] = useState(false);
  type TrackingAudit = { id: string; detail: string; createdAt: string; actor?: { name: string; employeeId: string } | null };
  const [trackingHistory, setTrackingHistory] = useState<TrackingAudit[]>([]);
  const canManageRoles = has(actor, "roles.manage");
  const canManageDepartments = has(actor, "departments.manage");
  const canManageSettings = has(actor, "settings.manage");
  const canViewAudit = has(actor, "audit_logs.view");

  const loadTrackingHistory = useCallback(async () => {
    if (!canViewAudit) return;
    const { response, data } = await api("/api/audit-logs?action=TRACKING_CONFIG_UPDATED&limit=6");
    if (response.ok) setTrackingHistory((data.logs as TrackingAudit[]) || []);
  }, [api, canViewAudit]);

  const load = useCallback(async () => {
    const { response, data } = await api("/api/admin-config");
    if (!response.ok) return notify("error", String(data.error || "Could not load administration."));
    setRoles((data.roles as Role[]) || []);
    setPermissions((data.permissions as Permission[]) || []);
    setDepartments((data.departments as Department[]) || []);
    setSettings((data.settings as Setting[]) || []);
    setManagers((data.managers as Manager[]) || []);
    const tc = await api("/api/tracking/config");
    if (tc.response.ok) setTracking((tc.data.config as TrackingConfig) || null);
    await loadTrackingHistory();
  }, [api, notify, loadTrackingHistory]);

  useDeferredLoad(load);

  const toggleDraftDay = (day: number) => setTrackingDraft((draft) => {
    if (!draft) return draft;
    const days = draft.workHours.days.includes(day)
      ? draft.workHours.days.filter((value) => value !== day)
      : [...draft.workHours.days, day].sort((a, b) => a - b);
    return { ...draft, workHours: { ...draft.workHours, days } };
  });

  const saveTracking = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!trackingDraft) return;
    setSavingTracking(true);
    const { response, data } = await api("/api/tracking/config", {
      method: "PUT",
      body: JSON.stringify({
        mode: trackingDraft.mode,
        workHours: trackingDraft.workHours,
        geofences: trackingDraft.geofences.map((fence) => ({
          id: fence.id || undefined,
          name: fence.name.trim(),
          latitude: Number(fence.latitude),
          longitude: Number(fence.longitude),
          radiusMeters: Number(fence.radiusMeters),
        })),
      }),
    });
    setSavingTracking(false);
    if (!response.ok) return notify("error", String(data.error || "Could not update tracking configuration."));
    setTracking((data.config as TrackingConfig) || null);
    setTrackingDraft(null);
    notify("success", "Tracking policy updated.");
    await loadTrackingHistory();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor) return;
    const form = event.currentTarget;
    const raw = Object.fromEntries(new FormData(form).entries());
    const isExisting = Boolean(editor.record);
    let payload: Record<string, unknown> = { action: editor.kind };

    if (editor.kind === "ROLE") {
      const selectedPermissions = new FormData(form).getAll("permissions").map(String);
      payload = {
        ...payload,
        key: String(raw.key || (editor.record as Role | undefined)?.key || ""),
        name: raw.name,
        description: raw.description,
        permissions: selectedPermissions,
        dataScope: raw.dataScope,
        active: raw.active === "on",
      };
    } else if (editor.kind === "DEPARTMENT") {
      payload = {
        ...payload,
        id: (editor.record as Department | undefined)?.id,
        key: raw.key,
        name: raw.name,
        description: raw.description,
        managerUserId: raw.managerUserId || null,
        status: raw.status || "ACTIVE",
      };
    } else {
      try {
        payload = {
          ...payload,
          key: (editor.record as Setting).key,
          value: JSON.parse(String(raw.value || "null")),
        };
      } catch {
        return notify("error", "Setting value must be valid JSON.");
      }
    }

    const { response, data } = await api("/api/admin-config", {
      method: isExisting ? "PATCH" : "POST",
      body: JSON.stringify(payload),
    });
    if (!response.ok) return notify("error", String(data.error || "Could not save administration record."));
    notify("success", `${editor.kind.toLowerCase()} ${isExisting ? "updated" : "created"}.`);
    setEditor(null);
    setSelected(null);
    await load();
  };

  const permissionGroups = permissions.reduce<Record<string, Permission[]>>((groups, permission) => {
    (groups[permission.category] ||= []).push(permission);
    return groups;
  }, {});

  return <PageShell
    title="Administration"
    description="Roles, permissions, departments, and protected system settings."
    icon={<Settings2 size={22} />}
    actions={<>
      <button className="secondary-button" onClick={() => load()}><RefreshCw size={16} />Refresh</button>
      {canManageDepartments && <button className="secondary-button" onClick={() => setEditor({ kind: "DEPARTMENT" })}>New department</button>}
      {canManageRoles && <button className="primary-button" onClick={() => setEditor({ kind: "ROLE" })}>New role</button>}
    </>}
  >
    <div className="admin-grid">
      {canManageSettings && <DeviceReleaseCenter api={api} notify={notify} />}
      {canViewAudit && <SystemHealthCenter api={api} notify={notify} />}
      <div className="enterprise-panel">
        <div className="panel-title-row"><div><h3>Roles & permissions</h3><p>{roles.length} active role definitions.</p></div></div>
        {roles.map((role) => <button className="admin-row" key={role.key} onClick={() => setSelected({ kind: "ROLE", record: role })}><ShieldCheck size={18} /><span><strong>{role.name}</strong><small>{role.permissions.length} permissions · {role.dataScope.toLowerCase()} scope · {role.isSystem ? "System role" : "Custom role"}</small></span><StatusBadge value={role.active ? "ACTIVE" : "INACTIVE"} /></button>)}
      </div>
      <div className="enterprise-panel">
        <div className="panel-title-row"><div><h3>Departments</h3><p>Assignment and management structure.</p></div></div>
        {departments.map((department) => <button className="admin-row" key={department.id} onClick={() => setSelected({ kind: "DEPARTMENT", record: department })}><UsersRound size={18} /><span><strong>{department.name}</strong><small>{department.description || "No description"}</small></span><StatusBadge value={department.status} /></button>)}
      </div>
      <div className="enterprise-panel span-two">
        <div className="panel-title-row">
          <div><h3>Live tracking policy</h3><p>How and when field employees are tracked. Read by the mobile app on start.</p></div>
          {canManageSettings && tracking && <button className="secondary-button" onClick={() => setTrackingDraft(structuredClone(tracking))}>Edit policy</button>}
        </div>
        {tracking ? <DetailGrid rows={[
          ["Mode", tracking.mode === "WORK_HOURS_GEOFENCE" ? "Work hours + geofence" : "Shift-bounded (check-in to check-out)"],
          ["Work hours", `${tracking.workHours.start}–${tracking.workHours.end} (${tracking.workHours.timezone})`],
          ["Working days", tracking.workHours.days.length ? tracking.workHours.days.map((day) => WEEKDAYS[day]).join(", ") : "None"],
          ["Geofences", tracking.geofences.length ? tracking.geofences.map((fence) => `${fence.name} (${Math.round(fence.radiusMeters)}m)`).join(" · ") : "None"],
          ["Sampling", `every ${tracking.intervalSeconds}s · store on ≥${tracking.minimumMovementMeters}m movement`],
        ]} /> : <p className="field-roster-empty">Tracking policy is unavailable.</p>}
        {canViewAudit && <div className="tracking-history">
          <h4>Recent policy changes</h4>
          {trackingHistory.length ? <ul className="tracking-history-list">
            {trackingHistory.map((entry) => <li key={entry.id}>
              <span className="tracking-history-dot" aria-hidden="true" />
              <div>
                <strong>{entry.actor?.name || "Unknown"}</strong>
                <span>{entry.detail}</span>
              </div>
              <time dateTime={entry.createdAt}>{dateTime(entry.createdAt)}</time>
            </li>)}
          </ul> : <p className="field-roster-empty">No policy changes recorded yet.</p>}
        </div>}
      </div>
      <div className="enterprise-panel span-two">
        <div className="panel-title-row"><div><h3>System settings</h3><p>Reviewed, auditable runtime configuration.</p></div></div>
        <div className="settings-grid">{settings.map((setting) => <button key={setting.key} onClick={() => setSelected({ kind: "SETTING", record: setting })}><span>{setting.category}</span><strong>{setting.key}</strong><p>{JSON.stringify(setting.value)}</p></button>)}</div>
      </div>
    </div>

    {trackingDraft && <DetailDrawer
      title="Edit live tracking policy"
      subtitle="Applies to all field employees. Changes are permission-checked and written to the audit log."
      onClose={() => setTrackingDraft(null)}
    >
      <form className="enterprise-form" onSubmit={saveTracking}>
        <label>Tracking mode
          <select value={trackingDraft.mode} onChange={(event) => setTrackingDraft({ ...trackingDraft, mode: event.target.value as TrackingConfig["mode"] })}>
            <option value="SHIFT_BOUNDED">Shift-bounded — track between check-in and check-out</option>
            <option value="WORK_HOURS_GEOFENCE">Work hours + geofence — track during hours and work zones</option>
          </select>
        </label>
        <div className="form-two">
          <label>Work-hours start<input type="time" value={trackingDraft.workHours.start} onChange={(event) => setTrackingDraft({ ...trackingDraft, workHours: { ...trackingDraft.workHours, start: event.target.value } })} required /></label>
          <label>Work-hours end<input type="time" value={trackingDraft.workHours.end} onChange={(event) => setTrackingDraft({ ...trackingDraft, workHours: { ...trackingDraft.workHours, end: event.target.value } })} required /></label>
        </div>
        <label>Timezone<input value={trackingDraft.workHours.timezone} onChange={(event) => setTrackingDraft({ ...trackingDraft, workHours: { ...trackingDraft.workHours, timezone: event.target.value } })} placeholder="Asia/Dhaka" required /></label>
        <fieldset className="permission-editor">
          <legend>Working days</legend>
          <div className="tracking-day-row">{WEEKDAYS.map((label, day) => <label key={day} className="tracking-day-chip"><input type="checkbox" checked={trackingDraft.workHours.days.includes(day)} onChange={() => toggleDraftDay(day)} />{label}</label>)}</div>
        </fieldset>
        <fieldset className="tracking-fieldset">
          <legend>Geofenced work zones</legend>
          {trackingDraft.geofences.length === 0 && <p className="field-roster-empty">No zones. Add one to auto-track inside it.</p>}
          {trackingDraft.geofences.map((fence, index) => <div className="tracking-geofence-row" key={index}>
            <MapPin size={16} aria-hidden="true" />
            <input aria-label="Zone name" placeholder="Zone name" value={fence.name} onChange={(event) => setTrackingDraft({ ...trackingDraft, geofences: trackingDraft.geofences.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} />
            <input aria-label="Latitude" type="number" step="any" placeholder="Lat" value={fence.latitude} onChange={(event) => setTrackingDraft({ ...trackingDraft, geofences: trackingDraft.geofences.map((item, i) => i === index ? { ...item, latitude: Number(event.target.value) } : item) })} />
            <input aria-label="Longitude" type="number" step="any" placeholder="Lng" value={fence.longitude} onChange={(event) => setTrackingDraft({ ...trackingDraft, geofences: trackingDraft.geofences.map((item, i) => i === index ? { ...item, longitude: Number(event.target.value) } : item) })} />
            <input aria-label="Radius in meters" type="number" step="1" placeholder="Radius m" value={fence.radiusMeters} onChange={(event) => setTrackingDraft({ ...trackingDraft, geofences: trackingDraft.geofences.map((item, i) => i === index ? { ...item, radiusMeters: Number(event.target.value) } : item) })} />
            <button type="button" className="icon-button" aria-label="Remove zone" onClick={() => setTrackingDraft({ ...trackingDraft, geofences: trackingDraft.geofences.filter((_, i) => i !== index) })}><Trash2 size={16} /></button>
          </div>)}
          <button type="button" className="secondary-button small" onClick={() => setTrackingDraft({ ...trackingDraft, geofences: [...trackingDraft.geofences, { id: "", name: "", latitude: 23.8103, longitude: 90.4125, radiusMeters: 150 }] })}><Plus size={16} />Add zone</button>
        </fieldset>
        <button className="primary-button" type="submit" disabled={savingTracking}><Navigation size={16} />{savingTracking ? "Saving…" : "Save tracking policy"}</button>
      </form>
    </DetailDrawer>}

    {selected && <DetailDrawer
      title={selected.kind === "ROLE" ? selected.record.name : selected.kind === "DEPARTMENT" ? selected.record.name : selected.record.key}
      subtitle={selected.record.description}
      onClose={() => setSelected(null)}
    >
      {selected.kind === "ROLE" && <>
        <DetailGrid rows={[["Role key", selected.record.key], ["Type", selected.record.isSystem ? "System role" : "Custom role"], ["Status", selected.record.active ? "ACTIVE" : "INACTIVE"], ["Data scope", selected.record.dataScope], ["Permission count", selected.record.permissions.length]]} />
        <div className="permission-summary">{selected.record.permissions.map((permission) => <code key={permission}>{permission}</code>)}</div>
        {canManageRoles && <div className="detail-actions"><button className="primary-button" onClick={() => setEditor({ kind: "ROLE", record: selected.record })}>Edit role</button></div>}
      </>}
      {selected.kind === "DEPARTMENT" && <>
        <DetailGrid rows={[["Department key", selected.record.key], ["Status", selected.record.status], ["Manager", managers.find((manager) => manager.id === selected.record.managerUserId)?.name || "Not assigned"]]} />
        {canManageDepartments && <div className="detail-actions"><button className="primary-button" onClick={() => setEditor({ kind: "DEPARTMENT", record: selected.record })}>Edit department</button></div>}
      </>}
      {selected.kind === "SETTING" && <>
        <DetailGrid rows={[["Category", selected.record.category], ["Key", selected.record.key]]} />
        <pre className="record-json">{JSON.stringify(selected.record.value, null, 2)}</pre>
        {canManageSettings && <div className="detail-actions"><button className="primary-button" onClick={() => setEditor({ kind: "SETTING", record: selected.record })}>Edit setting</button></div>}
      </>}
    </DetailDrawer>}

    {editor && <DetailDrawer
      title={`${editor.record ? "Edit" : "Create"} ${editor.kind.toLowerCase()}`}
      subtitle="Changes are validated, permission-checked, and written to the audit log."
      onClose={() => setEditor(null)}
    >
      <form className="enterprise-form" onSubmit={submit}>
        {editor.kind === "ROLE" && (() => {
          const role = editor.record as Role | undefined;
          return <>
            <label>Role key<input name="key" defaultValue={role?.key || ""} disabled={Boolean(role)} required placeholder="REGIONAL_MANAGER" /></label>
            <label>Display name<input name="name" defaultValue={role?.name || ""} required /></label>
            <label>Description<textarea name="description" defaultValue={role?.description || ""} rows={3} /></label>
            <label>Authorized data scope<select name="dataScope" defaultValue={role?.dataScope || "SELF"}><option value="SELF">Self only</option><option value="TEAM">Assigned team</option><option value="ORGANIZATION">Organization-wide</option></select></label>
            <label className="toggle-line"><input type="checkbox" name="active" defaultChecked={role?.active ?? true} disabled={role?.isSystem} />Active role</label>
            <fieldset className="permission-editor"><legend>Permissions</legend>{Object.entries(permissionGroups).map(([category, rows]) => <section key={category}><h4>{category}</h4>{rows.map((permission) => <label key={permission.key}><input type="checkbox" name="permissions" value={permission.key} defaultChecked={role?.permissions.includes(permission.key)} /><span><strong>{permission.name}</strong><small>{permission.description}</small></span></label>)}</section>)}</fieldset>
          </>;
        })()}
        {editor.kind === "DEPARTMENT" && (() => {
          const department = editor.record as Department | undefined;
          return <>
            <label>Department key<input name="key" defaultValue={department?.key || ""} disabled={Boolean(department)} required placeholder="FIELD_SALES" /></label>
            <label>Name<input name="name" defaultValue={department?.name || ""} required /></label>
            <label>Description<textarea name="description" defaultValue={department?.description || ""} rows={3} /></label>
            <label>Manager<select name="managerUserId" defaultValue={department?.managerUserId || ""}><option value="">Not assigned</option>{managers.map((manager) => <option key={manager.id} value={manager.id}>{manager.name} · {manager.employeeId}</option>)}</select></label>
            <label>Status<select name="status" defaultValue={department?.status || "ACTIVE"}><option>ACTIVE</option><option>INACTIVE</option></select></label>
          </>;
        })()}
        {editor.kind === "SETTING" && (() => {
          const setting = editor.record as Setting;
          return <>
            <DetailGrid rows={[["Setting", setting.key], ["Category", setting.category]]} />
            <label>JSON value<textarea name="value" defaultValue={JSON.stringify(setting.value, null, 2)} rows={8} spellCheck={false} required /></label>
          </>;
        })()}
        <button className="primary-button" type="submit">Save changes</button>
      </form>
    </DetailDrawer>}
  </PageShell>;
}
