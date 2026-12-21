"use client";

import { CalendarCheck, Download, RefreshCw } from "lucide-react";
import { useCallback, useState } from "react";
import type { EnterprisePagination as Pagination, ModuleProps } from "./contracts";
import { ENTERPRISE_PERMISSIONS } from "./contracts";
import { businessTimeZone, dateOnly, dateTime, DetailDrawer, DetailGrid, GeoAction, has, Metric, PageShell, Pager, sessionDuration, StatePanel, StatusBadge, useDeferredLoad, useMinuteClock } from "./shared";

function attendanceInputDate(dayOffset = 0) {
  const parts = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: businessTimeZone() })
    .formatToParts(new Date(Date.now() + dayOffset * 86_400_000));
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export function AttendanceWorkspace({ actor, api, notify }: ModuleProps) {
  type Row = {
    id: string;
    employeeId: string;
    date: string;
    checkInTime: string;
    checkOutTime: string | null;
    status: string;
    closureType?: "MANUAL" | "AUTO_CLOSED" | "DEVICE_SWITCH" | "LOCATION_OFF";
    locationOffMinutes?: number;
    deviceId?: string | null;
    workingDurationMinutes: number;
    trackingSessionId?: string | null;
    employee?: { name: string; employeeId: string; department?: string; designation?: string } | null;
    checkInLocation: { accuracy: number };
    checkOutLocation?: { accuracy: number } | null;
  };

  const [rows, setRows] = useState<Row[]>([]);
  const [active, setActive] = useState<Row | null>(null);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Row | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFrom, setExportFrom] = useState(() => attendanceInputDate(-6));
  const [exportTo, setExportTo] = useState(() => attendanceInputDate());
  const [includeFriday, setIncludeFriday] = useState(false);
  const nowMs = useMinuteClock();
  const load = useCallback(async (page = 1) => {
    setLoading(true);
    const { response, data } = await api(`/api/attendance?page=${page}&limit=20`);
    setLoading(false);
    if (!response.ok) return notify("error", String(data.error || "Could not load attendance."));
    setRows((data.attendance as Row[]) || []);
    setActive((data.active as Row | null) || null);
    setPagination(data.pagination as Pagination);
  }, [api, notify]);

  useDeferredLoad(load);

  const exportAttendance = async () => {
    if (!exportFrom || !exportTo || exportFrom > exportTo) return notify("warning", "Choose a valid attendance date range.");
    setExporting(true);
    try {
      const params = new URLSearchParams({ from: exportFrom, to: exportTo, includeFriday: String(includeFriday) });
      const requestExport = () => fetch(`/api/attendance/export?${params}`, { cache: "no-store", credentials: "same-origin" });
      let response = await requestExport();
      if (response.status === 401) {
        const refreshed = await fetch("/api/auth/refresh", { method: "POST", cache: "no-store", credentials: "same-origin" });
        if (refreshed.ok) response = await requestExport();
      }
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        return notify("error", data.error || "Could not export the attendance review.");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const filename = disposition.match(/filename="([^"]+)"/i)?.[1] || `Harrington_Attendance_Review_${exportFrom}_to_${exportTo}.xlsx`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      notify("success", "Attendance XLSX review downloaded.");
    } finally {
      setExporting(false);
    }
  };

  const post = async (action: "CHECK_IN" | "CHECK_OUT", position: GeolocationPosition) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const location = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        capturedAt: new Date(position.timestamp).toISOString(),
      };
      const reason = position.coords.accuracy > 100
        ? window.prompt("GPS accuracy is above 100 metres. Explain why this attendance action should still be saved:", "")?.trim()
        : "";
      if (position.coords.accuracy > 100 && !reason) {
        notify("warning", "A reason is required when GPS accuracy remains above 100 metres.");
        return;
      }
      const { response, data } = await api("/api/attendance", {
        method: "POST",
        body: JSON.stringify({ action, location, notes: reason, enableTracking: action === "CHECK_IN" }),
      });
      if (!response.ok) {
        await load();
        return notify(response.status === 409 ? "warning" : "error", String(data.error || "Attendance action failed."));
      }
      notify("success", action === "CHECK_IN" ? "Checked in. Foreground heartbeat checkpoints are ready." : "Checked out and checkpoint capture stopped.");
      window.dispatchEvent(new Event("harrington:attendance-change"));
      await load();
    } finally {
      setSubmitting(false);
    }
  };

  return <PageShell
    title="Attendance"
    description="GPS-verified check-in, check-out, duration, and foreground checkpoint status."
    icon={<CalendarCheck size={22} />}
    actions={<>
      <button className="secondary-button" onClick={() => load(pagination.page)}><RefreshCw size={16} />Refresh</button>
      {active && has(actor, ENTERPRISE_PERMISSIONS.attendanceCheckout)
        ? <GeoAction label={submitting ? "Processing…" : "Check out"} onPosition={(position) => void post("CHECK_OUT", position)} onError={(message) => notify("error", message)} />
        : has(actor, ENTERPRISE_PERMISSIONS.attendanceCheckin)
          ? <GeoAction label={submitting ? "Processing…" : "Check in"} onPosition={(position) => void post("CHECK_IN", position)} onError={(message) => notify("error", message)} />
          : null}
    </>}
  >
    {has(actor, ENTERPRISE_PERMISSIONS.reportsExport) && <section className="enterprise-panel attendance-export-panel" aria-labelledby="attendance-export-title">
      <div><p className="eyebrow">MANAGEMENT EXPORT</p><h3 id="attendance-export-title">Employee attendance review</h3><p>Download operational employees’ day-by-day check-in, check-out, missed-day, and session details. Management and QA accounts are excluded.</p></div>
      <div className="attendance-export-controls">
        <label><span>From</span><input type="date" value={exportFrom} max={exportTo} onChange={(event) => setExportFrom(event.target.value)} /></label>
        <label><span>To</span><input type="date" value={exportTo} min={exportFrom} onChange={(event) => setExportTo(event.target.value)} /></label>
        <label className="attendance-export-check"><input type="checkbox" checked={includeFriday} onChange={(event) => setIncludeFriday(event.target.checked)} /><span>Include Friday</span></label>
        <button className="primary-button" disabled={exporting} onClick={() => void exportAttendance()}><Download size={16} />{exporting ? "Preparing XLSX…" : "Download XLSX"}</button>
      </div>
      <small>Maximum 31 calendar days. Friday is treated as the weekly off-day unless included.</small>
    </section>}
    <div className="enterprise-kpi-grid compact">
      <Metric label="Current session" value={active ? "Checked in" : "Not checked in"} hint={active ? dateTime(active.checkInTime) : "Live tracking starts when you check in"} />
      <Metric label="Visible records" value={pagination.total} hint="Within your authorized scope" />
      <Metric label="Live tracking" value={active ? "Active" : "Stopped"} hint="Location is tracked continuously while you are checked in" />
      <Metric label="Today" value={new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: businessTimeZone() }).format(new Date())} hint={`${businessTimeZone()} business date`} />
    </div>
    <div className="enterprise-panel">
      <div className="panel-title-row"><div><h3>Attendance sessions</h3><p>Open any row for location accuracy and complete timestamps.</p></div></div>
      {loading
        ? <StatePanel title="Loading attendance" detail="Preparing authorized attendance sessions." tone="loading" />
        : rows.length === 0
          ? <StatePanel title="No attendance sessions" detail="A session appears after an employee checks in." />
          : <><div className="responsive-table enterprise-desktop-table"><table><caption className="sr-only">Attendance sessions within your authorized scope</caption><thead><tr><th scope="col">Employee</th><th scope="col">Date</th><th scope="col">Check in</th><th scope="col">Check out</th><th scope="col">Duration</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><strong>{row.employee?.name || row.employeeId}</strong><small>{row.employee?.employeeId || ""}</small></td><td>{dateOnly(row.date)}</td><td>{dateTime(row.checkInTime)}</td><td>{dateTime(row.checkOutTime)}</td><td>{sessionDuration(row, nowMs)}{row.locationOffMinutes ? <small>Location off {row.locationOffMinutes} min</small> : null}</td><td><StatusBadge value={row.closureType === "AUTO_CLOSED" ? "AUTO CLOSED" : row.closureType === "DEVICE_SWITCH" ? "DEVICE SWITCHED" : row.closureType === "LOCATION_OFF" ? "LOCATION OFF" : row.status} /></td><td><button className="table-action" onClick={() => setSelected(row)}>View</button></td></tr>)}</tbody></table></div><div className="enterprise-mobile-cards">{rows.map((row) => <article className="enterprise-record-card" key={`mobile-${row.id}`}><header><div><strong>{row.employee?.name || row.employeeId}</strong><small>{row.employee?.employeeId || dateOnly(row.date)}</small></div><StatusBadge value={row.closureType === "AUTO_CLOSED" ? "AUTO CLOSED" : row.closureType === "DEVICE_SWITCH" ? "DEVICE SWITCHED" : row.closureType === "LOCATION_OFF" ? "LOCATION OFF" : row.status} /></header><dl><div><dt>Date</dt><dd>{dateOnly(row.date)}</dd></div><div><dt>Check in</dt><dd>{dateTime(row.checkInTime)}</dd></div><div><dt>Check out</dt><dd>{dateTime(row.checkOutTime)}</dd></div><div><dt>Duration</dt><dd>{sessionDuration(row, nowMs)}{row.locationOffMinutes ? ` · Location off ${row.locationOffMinutes} min` : ""}</dd></div></dl><button className="table-action" onClick={() => setSelected(row)}>View attendance</button></article>)}</div></>}
      <Pager pagination={pagination} onPage={(page) => void load(page)} />
    </div>
    {selected && <DetailDrawer title={`${selected.employee?.name || selected.employeeId} attendance`} subtitle={dateOnly(selected.date)} onClose={() => setSelected(null)}><DetailGrid rows={[["Status", selected.status], ["Closure", selected.closureType === "AUTO_CLOSED" ? "Auto-closed at day end" : selected.closureType === "DEVICE_SWITCH" ? "Checked out automatically (checked in on another device)" : selected.closureType === "LOCATION_OFF" ? "Checked out automatically (phone Location stayed off)" : selected.checkOutTime ? "Manual checkout" : "Open session"], ["Check in", dateTime(selected.checkInTime)], ["Check-in accuracy", `${Math.round(selected.checkInLocation.accuracy)} m`], ["Check out", dateTime(selected.checkOutTime)], ["Check-out accuracy", selected.checkOutLocation ? `${Math.round(selected.checkOutLocation.accuracy)} m` : "—"], ["Device", selected.deviceId || "—"], ["Working duration", sessionDuration(selected, nowMs)], ["Location off (unverified)", `${selected.locationOffMinutes ?? 0} min`]]} /></DetailDrawer>}
  </PageShell>;
}
