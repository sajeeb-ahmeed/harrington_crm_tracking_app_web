"use client";
import { Activity, BatteryCharging, CheckCircle2, CircleAlert, Clock3, Crosshair, LocateFixed, MapPin, MapPinned, RefreshCw, Route, Search, ShieldCheck, Signal, Smartphone, UsersRound, WifiOff, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { io } from "socket.io-client";
import type { EnterprisePagination as Pagination, ModuleProps } from "./contracts";
import { ENTERPRISE_PERMISSIONS } from "./contracts";
import { dateTime, DetailGrid, has, PageShell, Pager, StatePanel, useDeferredLoad } from "./shared";
import { Avatar } from "../components/primitives";
import { LocationOffBanner } from "./LocationOffBanner";
import { useLocationTeamMap } from "../hooks/useLocationTeamMap";
import { useEmployeeMovementMaps } from "../hooks/useEmployeeMovementMaps";
import { currentPlaceText, isNewerPosition, trackingStatusLabel, type LocationDaySummary as DaySummary, type LocationDwellSegment as DwellSegment, type LocationEmployee as Employee, type LocationHour as Hour, type LocationPoint as RoutePoint, type LocationTimelineEntry as TimelineEntry, type LocationTrackingSession as Tracking, type TrackingIncidentView } from "./location-workspace-model";
export function LocationWorkspace({ actor, api, notify, focusEmployeeId = null }: ModuleProps & { focusEmployeeId?: string | null }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selected, setSelected] = useState<Employee | null>(null);
  const [hours, setHours] = useState<Hour[]>([]);
  const [daySummary, setDaySummary] = useState<DaySummary | null>(null);
  const [dwellSegments, setDwellSegments] = useState<DwellSegment[]>([]);
  const [historyPagination, setHistoryPagination] = useState<Pagination>({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [sessionPagination, setSessionPagination] = useState<Pagination>({ page: 1, limit: 12, total: 0, totalPages: 1 });
  const [timelinePage, setTimelinePage] = useState(1);
  const [trackingSessions, setTrackingSessions] = useState<Tracking[]>([]);
  const [selectedWorkSession, setSelectedWorkSession] = useState<Tracking | null>(null);
  const [routeSourcePoints, setRouteSourcePoints] = useState<RoutePoint[]>([]);
  const [routePointCount, setRoutePointCount] = useState(0);
  const [routeSampled, setRouteSampled] = useState(false);
  const [sessionFilters, setSessionFilters] = useState({ from: "", to: "", status: "ALL" });
  const [eventFilter, setEventFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyMapScopeKey, setHistoryMapScopeKey] = useState("");
  const [diagnosticEmployeeId, setDiagnosticEmployeeId] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<TrackingIncidentView[]>([]);
  const [incidentSummary, setIncidentSummary] = useState({ open: 0, acknowledged: 0, escalated: 0, recoveredToday: 0, overdue: 0 });
  const [incidentFilter, setIncidentFilter] = useState<"ACTIVE" | "RECOVERED" | "ALL">("ACTIVE");
  const [acknowledgingIncidentId, setAcknowledgingIncidentId] = useState<string | null>(null);
  const [lastRefreshAt, setLastRefreshAt] = useState<Date | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [urlFocusEmployeeId] = useState(() => typeof window === "undefined" ? null : new URL(window.location.href).searchParams.get("employee"));
  const [rosterPage, setRosterPage] = useState(1);
  const [rosterFilters, setRosterFilters] = useState({ employee: "", department: "ALL", status: "ALL" });
  const loadInFlightRef = useRef(false);
  const initialAuditPendingRef = useRef(true);
  const historyRequestIdRef = useRef(0);
  const sessionRequestIdRef = useRef(0);
  const openHistoryRef = useRef<(employee: Employee) => void>(() => undefined);
  const selectedRef = useRef<Employee | null>(null);
  const selectedWorkSessionRef = useRef<Tracking | null>(null);
  const appliedFocusRef = useRef<string | null>(null);
  const syncCursorRef = useRef<string | null>(null);
  const { mapNode, reframeTeam } = useLocationTeamMap(employees, selected?.id ?? null, openHistoryRef);
  const rosterLimit = 20;
  const load = useCallback(async (silent = false) => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    if (silent) setRefreshing(true);
    else setLoading(true);
    const auditCurrentView = initialAuditPendingRef.current;
    initialAuditPendingRef.current = false;
    try {
      const [{ response, data }, incidentResult] = await Promise.all([
        api(`/api/locations?mode=current${auditCurrentView ? "&audit=true" : ""}`),
        api(`/api/tracking/incidents?status=${incidentFilter}&limit=50`),
      ]);
      if (!response.ok) return notify("error", String(data.error || "Could not load location dashboard."));
      const nextEmployees = (data.employees as Employee[]) || [];
      syncCursorRef.current = typeof data.syncCursor === "string" ? data.syncCursor : new Date().toISOString();
      setEmployees(nextEmployees);
      setSelected((current) => current ? nextEmployees.find((employee) => employee.id === current.id) || current : null);
      if (incidentResult.response.ok) {
        setIncidents((incidentResult.data.incidents as TrackingIncidentView[]) || []);
        setIncidentSummary((incidentResult.data.summary as typeof incidentSummary) || { open: 0, acknowledged: 0, escalated: 0, recoveredToday: 0, overdue: 0 });
      }
      setLastRefreshAt(new Date());
    } finally {
      loadInFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [api, incidentFilter, notify]);
  useDeferredLoad(load);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => {
    const socket = io({ path: "/socket.io", transports: ["websocket", "polling"] });
    type RealtimeLocationUpdate = { employeeId?: string; cursor?: string; latest?: { latitude: number; longitude: number; accuracy: number; capturedAt: string; source?: string; speedMetersPerSecond?: number | null; headingDegrees?: number | null }; latitude?: number; longitude?: number; accuracy?: number; capturedAt?: string; source?: string; speedMetersPerSecond?: number | null; headingDegrees?: number | null; points?: unknown[] };
    const applyUpdate = (update: RealtimeLocationUpdate) => {
      if (update.cursor) syncCursorRef.current = update.cursor;
      if (!update.employeeId) return;
      const source = update.latest ?? (
        Number.isFinite(update.latitude) && Number.isFinite(update.longitude) && update.capturedAt
          ? {
              latitude: Number(update.latitude),
              longitude: Number(update.longitude),
              accuracy: Number(update.accuracy ?? 0),
              capturedAt: update.capturedAt,
              source: update.source,
              speedMetersPerSecond: update.speedMetersPerSecond,
              headingDegrees: update.headingDegrees,
            }
          : null
      );
      if (!source) return;
      const latest = {
        id: `live-${update.employeeId}-${source.capturedAt}`,
        source: source.source || "HEARTBEAT",
        latitude: source.latitude,
        longitude: source.longitude,
        accuracy: source.accuracy,
        capturedAt: source.capturedAt,
        speedMetersPerSecond: source.speedMetersPerSecond ?? null,
        headingDegrees: source.headingDegrees ?? null,
      };
      setEmployees((current) => current.map((employee) => employee.id === update.employeeId && isNewerPosition(latest, employee.lastLocation)
        ? { ...employee, lastLocation: latest, trackingHealth: "live" }
        : employee));
      setSelected((current) => current && current.id === update.employeeId && isNewerPosition(latest, current.lastLocation) ? { ...current, lastLocation: latest, trackingHealth: "live" } : current);
      setLastRefreshAt(new Date());
      const activeRouteSession = selectedWorkSessionRef.current;
      if (selectedRef.current?.id === update.employeeId && activeRouteSession?.status === "OPEN" && update.points?.length) {
        const incoming = update.points.filter((point): point is RoutePoint => {
          if (!point || typeof point !== "object") return false;
          const value = point as Partial<RoutePoint>;
          return typeof value.id === "string"
            && Number.isFinite(value.latitude)
            && Number.isFinite(value.longitude)
            && typeof value.capturedAt === "string"
            && value.attendanceSessionId === activeRouteSession.id;
        });
        if (incoming.length) {
          setRouteSourcePoints((current) => {
            const points = new Map(current.map((point) => [point.id, point]));
            let added = 0;
            incoming.forEach((point) => {
              if (!points.has(point.id)) added += 1;
              points.set(point.id, point);
            });
            if (added) setRoutePointCount((count) => count + added);
            return [...points.values()].sort((left, right) => new Date(left.capturedAt).getTime() - new Date(right.capturedAt).getTime());
          });
        }
      }
    };
    let deltaInFlight = false;
    const recoverDelta = async () => {
      if (deltaInFlight || document.visibilityState !== "visible" || !syncCursorRef.current) return;
      deltaInFlight = true;
      try {
        const { response, data } = await api(`/api/locations/delta?since=${encodeURIComponent(syncCursorRef.current)}`);
        if (!response.ok) return;
        if (data.requiresRosterRefresh) {
          await load(true);
          return;
        }
        ((data.updates as RealtimeLocationUpdate[]) || []).forEach(applyUpdate);
        if (typeof data.cursor === "string") syncCursorRef.current = data.cursor;
      } finally {
        deltaInFlight = false;
      }
    };
    socket.on("location:update", applyUpdate);
    socket.on("connect", () => {
      setSocketConnected(true);
      void recoverDelta();
    });
    socket.on("disconnect", () => setSocketConnected(false));
    socket.on("tracking:health", () => { if (document.visibilityState === "visible") void load(true); });
    socket.on("tracking:incident", () => { if (document.visibilityState === "visible") void load(true); });
    const deltaTimer = window.setInterval(() => { void recoverDelta(); }, 5_000);
    // A hidden tab skips updates: refresh the status too, not only the points.
    const resumeDelta = () => { if (document.visibilityState === "visible") void load(true).then(recoverDelta); };
    document.addEventListener("visibilitychange", resumeDelta);
    window.addEventListener("online", resumeDelta);
    return () => {
      window.clearInterval(deltaTimer);
      document.removeEventListener("visibilitychange", resumeDelta);
      window.removeEventListener("online", resumeDelta);
      socket.disconnect();
    };
  }, [api, load]);
  const routePoints = useMemo(() => routeSourcePoints
    .filter((point, index, points) => (
      point.verification !== "UNVERIFIED" &&
      Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
      Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180 &&
      Number.isFinite(point.accuracy) && point.accuracy > 0 && point.accuracy <= 100 &&
      !point.suspicionFlags?.includes("IMPLIED_SPEED_OVER_120_KMH") &&
      points.findIndex((candidate) => candidate.id === point.id) === index
    ))
    .sort((left, right) => new Date(left.capturedAt).getTime() - new Date(right.capturedAt).getTime()), [routeSourcePoints]);
  const { selectedMapNode, historyMapNode, resetAllMapViewports, resetHistoryMapViewport, focusCurrentPosition, fitSelectedRoute } = useEmployeeMovementMaps(selected, routePoints, historyMapScopeKey);
  const timelineEntries = useMemo<TimelineEntry[]>(() => {
    const entries = hours.reduce<TimelineEntry[]>((items, hour) => {
      if (hour.gap) items.push({ kind: "gap", key: `gap-${hour.hour}`, gap: hour.gap });
      else items.push(...hour.checkpoints.map((point) => ({ kind: "point" as const, key: point.id, point })));
      return items;
    }, []);
    return entries.sort((left, right) => new Date(right.kind === "gap" ? right.gap.to : right.point.capturedAt).getTime() - new Date(left.kind === "gap" ? left.gap.to : left.point.capturedAt).getTime());
  }, [hours]);
  const timelineLimit = 6;
  const timelineTotalPages = Math.max(1, Math.ceil(timelineEntries.length / timelineLimit));
  const safeTimelinePage = Math.min(timelinePage, timelineTotalPages);
  const visibleTimelineEntries = timelineEntries.slice((safeTimelinePage - 1) * timelineLimit, safeTimelinePage * timelineLimit);
  const loadSessionRoute = useCallback(async (employee: Employee, attendanceSessionId: string, page = 1, nextEventFilter = "ALL", silent = false) => {
    const requestId = ++historyRequestIdRef.current;
    if (!silent) setHistoryLoading(true);
    const params = new URLSearchParams({ mode: "session-route", granularity: "hour", employeeId: employee.id, attendanceSessionId, page: String(page), limit: "500" });
    if (nextEventFilter !== "ALL") params.set("source", nextEventFilter);
    const { response, data } = await api(`/api/locations?${params}`);
    if (requestId !== historyRequestIdRef.current) return;
    setHistoryLoading(false);
    if (!response.ok) {
      if (!silent) notify("error", String(data.error || "Could not load location history."));
      return;
    }
    const nextHours = (data.hours as Hour[]) || [];
    setHours(nextHours);
    setDaySummary((data.daySummary as DaySummary | null) || null);
    setDwellSegments((data.dwellSegments as DwellSegment[]) || []);
    setRouteSourcePoints((data.routePoints as RoutePoint[]) || []);
    setRoutePointCount(Number(data.routePointCount || 0));
    setRouteSampled(data.routeSampled === true);
    const nextSession = (data.session as Tracking | null) || null;
    setSelectedWorkSession(nextSession);
    if (nextSession) setTrackingSessions((current) => current.map((session) => session.id === nextSession.id ? nextSession : session));
    setHistoryPagination(data.pagination as Pagination);
    setHistoryMapScopeKey(`${employee.id}:${attendanceSessionId}`);
  }, [api, notify]);
  const loadSessions = useCallback(async (employee: Employee, page = 1, nextFilters = { from: "", to: "", status: "ALL" }, chooseDefault = false, routeEventFilter = eventFilter) => {
    const requestId = ++sessionRequestIdRef.current;
    if (chooseDefault) setHistoryLoading(true);
    const params = new URLSearchParams({ mode: "sessions", employeeId: employee.id, page: String(page), limit: "12" });
    if (nextFilters.from) params.set("from", nextFilters.from);
    if (nextFilters.to) params.set("to", nextFilters.to);
    if (nextFilters.status !== "ALL") params.set("status", nextFilters.status);
    const { response, data } = await api(`/api/locations?${params}`);
    if (requestId !== sessionRequestIdRef.current) return;
    if (!response.ok) {
      setHistoryLoading(false);
      notify("error", String(data.error || "Could not load work-session history."));
      return;
    }
    const sessions = (data.sessions as Tracking[]) || [];
    setTrackingSessions(sessions);
    setSessionPagination(data.pagination as Pagination);
    if (!chooseDefault) return;
    const defaultSessionId = String(data.defaultSessionId || sessions[0]?.id || "");
    if (!defaultSessionId) {
      setHistoryLoading(false);
      setSelectedWorkSession(null);
      setHours([]);
      setRouteSourcePoints([]);
      setRoutePointCount(0);
      setRouteSampled(false);
      setDaySummary(null);
      setDwellSegments([]);
      setHistoryMapScopeKey("");
      return;
    }
    setTimelinePage(1);
    await loadSessionRoute(employee, defaultSessionId, 1, routeEventFilter);
  }, [api, eventFilter, loadSessionRoute, notify]);
  const openHistory = useCallback(async (employee: Employee) => {
    if (selectedRef.current?.id !== employee.id) {
      resetAllMapViewports();
    }
    setSelected(employee);
    setHours([]);
    setRouteSourcePoints([]);
    setRoutePointCount(0);
    setRouteSampled(false);
    setDaySummary(null);
    setDwellSegments([]);
    setTrackingSessions([]);
    setSelectedWorkSession(null);
    setHistoryMapScopeKey("");
    setTimelinePage(1);
    setSessionFilters({ from: "", to: "", status: "ALL" });
    setEventFilter("ALL");
    if (!has(actor, ENTERPRISE_PERMISSIONS.locationHistory)) return;
    await loadSessions(employee, 1, { from: "", to: "", status: "ALL" }, true, "ALL");
  }, [actor, loadSessions, resetAllMapViewports]);
  const selectedEmployeeId = selected?.id ?? null;
  useEffect(() => {
    if (!selectedEmployeeId || selectedWorkSession?.status !== "OPEN" || !has(actor, ENTERPRISE_PERMISSIONS.locationHistory)) return;
    const timer = window.setInterval(() => {
      const employee = selectedRef.current;
      if (document.visibilityState === "visible" && employee?.id === selectedEmployeeId) {
        void loadSessionRoute(employee, selectedWorkSession.id, historyPagination.page, eventFilter, true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [actor, eventFilter, historyPagination.page, loadSessionRoute, selectedEmployeeId, selectedWorkSession]);
  useEffect(() => {
    openHistoryRef.current = (employee) => { void openHistory(employee); };
  }, [openHistory]);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  useEffect(() => {
    selectedWorkSessionRef.current = selectedWorkSession;
  }, [selectedWorkSession]);
  useEffect(() => {
    const requestedEmployeeId = focusEmployeeId || urlFocusEmployeeId;
    if (!requestedEmployeeId || appliedFocusRef.current === requestedEmployeeId || employees.length === 0) return;
    const employee = employees.find((item) => item.id === requestedEmployeeId);
    if (!employee) return;
    appliedFocusRef.current = requestedEmployeeId;
    const timer = window.setTimeout(() => { void openHistory(employee); }, 0);
    return () => window.clearTimeout(timer);
  }, [employees, focusEmployeeId, openHistory, urlFocusEmployeeId]);
  const applySessionFilters = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTimelinePage(1);
    if (selected) {
      resetHistoryMapViewport();
      await loadSessions(selected, 1, sessionFilters, true);
    }
  };
  const applyEventFilter = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTimelinePage(1);
    if (selected && selectedWorkSession) await loadSessionRoute(selected, selectedWorkSession.id, 1, eventFilter);
  };
  const selectWorkSession = async (session: Tracking) => {
    if (!selected || session.id === selectedWorkSession?.id) return;
    resetHistoryMapViewport();
    setTimelinePage(1);
    setSelectedWorkSession(session);
    setHours([]);
    setRouteSourcePoints([]);
    setRoutePointCount(0);
    setRouteSampled(false);
    await loadSessionRoute(selected, session.id, 1, eventFilter);
  };
  const runDeviceDiagnostic = async (employee: Employee) => {
    setDiagnosticEmployeeId(employee.id);
    const { response, data } = await api("/api/tracking/device-diagnostics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId: employee.id }),
    });
    setDiagnosticEmployeeId(null);
    if (!response.ok) return notify("error", String(data.error || "Could not review the latest device evidence."));
    const reliability = data.reliability as Employee["deviceReliability"];
    setEmployees((current) => current.map((item) => item.id === employee.id ? { ...item, deviceReliability: reliability } : item));
    setSelected((current) => current?.id === employee.id ? { ...current, deviceReliability: reliability } : current);
    notify(reliability?.status === "HEALTHY" ? "success" : "warning", `Evidence check complete: ${reliability?.status || "reviewed"}, score ${reliability?.score ?? "—"}.`);
  };
  const acknowledgeIncident = async (incident: TrackingIncidentView) => {
    setAcknowledgingIncidentId(incident.id);
    const { response, data } = await api("/api/tracking/incidents", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ incidentId: incident.id, action: "ACKNOWLEDGE", note: "Reviewed in the live operations workspace; recovery evidence is still required for automatic closure." }),
    });
    setAcknowledgingIncidentId(null);
    if (!response.ok) return notify("error", String(data.error || "Could not acknowledge the incident."));
    notify("success", "Incident acknowledged. It will close automatically after healthy device evidence returns.");
    await load(true);
  };
  const departments = [...new Set(employees.map((employee) => employee.department).filter((value): value is string => Boolean(value)))].sort();
  const filteredEmployees = employees.filter((employee) => {
    const query = rosterFilters.employee.trim().toLowerCase();
    if (query && !`${employee.name} ${employee.employeeId}`.toLowerCase().includes(query)) return false;
    if (rosterFilters.department !== "ALL" && employee.department !== rosterFilters.department) return false;
    if (rosterFilters.status === "CHECKED_IN" && !employee.attendance) return false;
    if (rosterFilters.status === "CHECKED_OUT" && employee.attendance) return false;
    if (!["ALL", "CHECKED_IN", "CHECKED_OUT"].includes(rosterFilters.status) && employee.trackingHealth !== rosterFilters.status) return false;
    return true;
  });
  const rosterPages = Math.max(1, Math.ceil(filteredEmployees.length / rosterLimit));
  const roster = filteredEmployees.slice((rosterPage - 1) * rosterLimit, rosterPage * rosterLimit);
  const checkedInCount = employees.filter((employee) => employee.attendance).length;
  const liveCount = employees.filter((employee) => employee.attendance && employee.trackingHealth === "live").length;
  const attentionCount = employees.filter((employee) => employee.attendance && employee.trackingHealth !== "live").length;
  const mappedCount = employees.filter((employee) => employee.attendance && employee.lastLocation).length;
  const checkedInDevices = employees.filter((employee) => employee.attendance);
  const employeeForIncident = (incident: TrackingIncidentView) => employees.find((employee) => employee.id === incident.employeeId);
  const incidentEvidenceSummary = (incident: TrackingIncidentView) => {
    const evidence = incident.evidence || {};
    const facts = [
      typeof evidence.ageSeconds === "number" ? `${evidence.ageSeconds}s without receipt` : null,
      typeof evidence.queueDepth === "number" ? `${evidence.queueDepth} queued` : null,
      evidence.appVersion ? `app ${String(evidence.appVersion)}` : null,
      evidence.buildNumber ? `build ${String(evidence.buildNumber)}` : null,
      evidence.manufacturer || evidence.modelName ? [evidence.manufacturer, evidence.modelName].filter(Boolean).join(" ") : null,
    ].filter(Boolean);
    return facts.join(" · ") || "Server evidence is available in the audit record.";
  };
  const workDurationLabel = (minutes: number) => {
    const safeMinutes = Math.max(0, Math.round(minutes || 0));
    const hours = Math.floor(safeMinutes / 60);
    const remainder = safeMinutes % 60;
    return hours ? `${hours}h ${remainder}m` : `${remainder}m`;
  };
  return <PageShell title="Live field operations" description="A clear, role-authorized view of who is active, where work is happening, and how each field route is progressing." icon={<MapPinned size={22} />} actions={<button className="secondary-button" onClick={() => void load(true)} disabled={refreshing}><RefreshCw size={16} className={refreshing ? "spin" : ""} />{refreshing ? "Refreshing" : "Refresh live view"}</button>}>
    <section className="location-command-summary" aria-label="Live field operations summary">
      <div><span className="location-summary-icon live"><Signal size={18} /></span><span><small>Live now</small><strong>{liveCount}</strong><em>up-to-date signals</em></span></div>
      <div><span className="location-summary-icon"><UsersRound size={18} /></span><span><small>Checked in</small><strong>{checkedInCount}</strong><em>active work sessions</em></span></div>
      <div><span className="location-summary-icon mapped"><LocateFixed size={18} /></span><span><small>Visible on map</small><strong>{mappedCount}</strong><em>current map points</em></span></div>
      <div><span className="location-summary-icon attention"><Activity size={18} /></span><span><small>Needs attention</small><strong>{attentionCount}</strong><em>delayed or missing sync</em></span></div>
    </section>
    <div className={`location-command-grid${selected ? " has-selection" : ""}`}>
      <section className="enterprise-panel location-roster" aria-label="Employee field status">
        <header className="location-roster-head">
          <div><span className="eyebrow">FIELD TEAM</span><h3>People & status</h3><p>{filteredEmployees.length} of {employees.length} employees shown</p></div>
          <span className="auto-refresh"><i />{lastRefreshAt ? `Updated ${lastRefreshAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Connecting"}</span>
        </header>
        <div className="location-roster-search">
          <label><span className="sr-only">Find employee</span><Search size={17} /><input value={rosterFilters.employee} placeholder="Find employee or ID" onChange={(event) => { setRosterPage(1); setRosterFilters((current) => ({ ...current, employee: event.target.value })); }} /></label>
          <select aria-label="Filter by team" value={rosterFilters.department} onChange={(event) => { setRosterPage(1); setRosterFilters((current) => ({ ...current, department: event.target.value })); }}><option value="ALL">All teams</option>{departments.map((department) => <option key={department}>{department}</option>)}</select>
          <select aria-label="Filter by field status" value={rosterFilters.status} onChange={(event) => { setRosterPage(1); setRosterFilters((current) => ({ ...current, status: event.target.value })); }}><option value="ALL">All states</option><option value="CHECKED_IN">Checked in</option><option value="CHECKED_OUT">Checked out</option><option value="live">Live now</option><option value="recovering">Recovering queue</option><option value="delayed">Signal delayed</option><option value="offline">Heartbeat offline</option><option value="permission_denied">Permission required</option><option value="gps_disabled">Device positioning off</option><option value="background_restricted">Background restricted</option><option value="service_stopped">Service stopped</option><option value="attention">Needs attention</option></select>
        </div>
        <div className="location-roster-list">
          {loading
            ? <StatePanel title="Preparing team status" detail="Connecting the authorized field view." tone="loading" />
            : roster.length === 0
              ? <StatePanel title="No matching employees" detail="Clear a filter to see more team members." />
              : roster.map((employee) => <button className={`location-person${selected?.id === employee.id ? " selected" : ""}`} key={employee.id} aria-pressed={selected?.id === employee.id} onClick={() => void openHistory(employee)}><span className="location-person-avatar"><Avatar name={employee.name} photoKey={employee.photoKey} small /><span className={employee.trackingHealth === "live" ? "presence active" : "presence"} /></span><span className="location-person-copy"><strong>{employee.name}</strong><small>{employee.employeeId} · {employee.designation || employee.role}</small><span className="location-person-place"><MapPin size={12} aria-hidden="true" />{employee.lastLocation ? currentPlaceText(employee.currentPlace) : "No mapped position"}</span></span><span className={`location-meta ${employee.trackingHealth === "live" ? "healthy" : "attention"}`}><strong>{trackingStatusLabel(employee.trackingHealth, Boolean(employee.attendance), employee.attendance?.locationOffNowMinutes)}</strong><small>{employee.trackingDiagnostics?.receivedAt ? `Received ${dateTime(employee.trackingDiagnostics.receivedAt)} · ${employee.trackingDiagnostics.quality || "—"} confidence` : employee.device?.lastSeenAt ? `Device receipt ${dateTime(employee.device.lastSeenAt)}` : "Waiting for first signal"}</small></span></button>)}
        </div>
        <Pager pagination={{ page: rosterPage, limit: rosterLimit, total: filteredEmployees.length, totalPages: rosterPages }} onPage={setRosterPage} />
      </section>
      <section className="enterprise-panel location-map-panel" aria-label="Live team map panel">
        <header className="location-map-head">
          <div><span className="eyebrow">TEAM OVERVIEW</span><h3>{selected ? `${selected.name} in team context` : "All active employees"}</h3><p>{selected ? "The selected employee is highlighted while the full active team remains visible." : "Select a person or marker to inspect current position and movement."}</p></div>
          <div className="location-map-tools"><span className={`map-stream-state ${socketConnected ? "connected" : "recovering"}`}><i />{socketConnected ? "Live stream" : "5s recovery sync"}</span><div className="map-legend" aria-label="Map status legend"><span><i className="live" />Live</span><span><i className="recovering" />Recovering</span><span><i className="delayed" />Delayed</span><span><i className="offline" />Offline</span><span><i className="selected" />Selected</span></div><button className="map-control-button" type="button" onClick={reframeTeam} disabled={mappedCount === 0}><LocateFixed size={14} />Fit active team</button></div>
        </header>
        <div className="team-map-canvas"><div ref={mapNode} className="live-map team-operations-map" aria-label="Authorized employee location map" />{loading && <div className="map-state-overlay loading"><RefreshCw className="spin" size={18} /><strong>Preparing live map</strong><span>Connecting authorized field signals.</span></div>}{!loading && mappedCount === 0 && <div className="map-state-overlay"><MapPinned size={20} /><strong>No active map points</strong><span>Checked-in positions will appear automatically when received.</span></div>}</div>
        <footer className="location-map-foot" aria-live="polite"><span><Crosshair size={16} />{selected ? `${selected.name} selected` : `${mappedCount} active map point${mappedCount === 1 ? "" : "s"}`}</span><small>Employees within 5 km appear as one compact team group. Select a group to reveal individual, status-aware positions. Checked-out employees remain available in the roster for history.</small></footer>
      </section>
      {selected && <aside className="enterprise-panel location-inspector" aria-label={`${selected.name} live movement details`}>
        <header className="location-inspector-head"><div className="location-detail-identity"><Avatar name={selected.name} photoKey={selected.photoKey} /><div><span className="eyebrow">EMPLOYEE FOCUS</span><strong>{selected.name}</strong><span>{selected.employeeId} · {selected.designation || selected.role}</span><small>{trackingStatusLabel(selected.trackingHealth, Boolean(selected.attendance), selected.attendance?.locationOffNowMinutes)}</small></div></div><button className="icon-button" aria-label="Close employee focus" onClick={() => setSelected(null)}><X size={18} /></button></header>
        <div className="location-inspector-scroll">
          <LocationOffBanner employee={selected} api={api} notify={notify} />
          <div className="movement-map-priority-grid">
            {selected.lastLocation ? <section className="street-location-card" aria-label={`Current street-level location for ${selected.name}`}>
              <div ref={selectedMapNode} className="live-map street-level-map" />
              <div className="street-location-copy">
                <span className="eyebrow">CURRENT POSITION</span>
                <h4>{currentPlaceText(selected.currentPlace)}</h4>
                <p>{selected.currentPlace?.street || selected.currentPlace?.address || "Coordinates received; street label is still resolving."}</p>
                <div className="street-location-facts"><span><Clock3 size={14} />Captured {dateTime(selected.lastLocation.capturedAt)}</span><span title="Device-reported horizontal uncertainty radius"><Crosshair size={14} />Estimated radius ±{Math.round(selected.lastLocation.accuracy)}m</span><span className={`quality-chip ${(selected.trackingDiagnostics?.quality || "LOW").toLowerCase()}`}>{selected.trackingDiagnostics?.quality || "LOW"} confidence</span></div>
                <div className="street-location-actions"><button className="secondary-button" type="button" onClick={focusCurrentPosition}><LocateFixed size={14} />Center current</button><a className="secondary-button" href={`https://www.openstreetmap.org/?mlat=${selected.lastLocation.latitude}&mlon=${selected.lastLocation.longitude}#map=19/${selected.lastLocation.latitude}/${selected.lastLocation.longitude}`} target="_blank" rel="noreferrer">Street map</a><a className="secondary-button" href={`https://www.google.com/maps?q=${selected.lastLocation.latitude},${selected.lastLocation.longitude}`} target="_blank" rel="noreferrer">Open in Google Maps</a></div>
              </div>
            </section> : <StatePanel title="No current map point" detail="This employee has no active position to display. Historical records remain available when authorized." />}
            <section className="movement-section movement-map-section"><div className="movement-section-head"><div><span className="eyebrow">SELECTED WORK SESSION</span><h4>{selectedWorkSession ? `${selectedWorkSession.status === "OPEN" ? "Active" : "Completed"} movement` : "Movement map"}</h4></div><div className="movement-map-meta"><small>{selectedWorkSession ? `${routePointCount} validated points${routeSampled ? ` · ${routePoints.length} shown` : ""} · ${dateTime(selectedWorkSession.checkInTime)}` : "Choose a session below"}</small>{routePoints.length > 0 && <button className="map-control-button" type="button" onClick={fitSelectedRoute}><Route size={14} />Fit full route</button>}</div></div>{historyLoading ? <StatePanel title="Loading movement" detail="Preparing this work session’s authorized route." tone="loading" /> : routePoints.length ? <><div ref={historyMapNode} className="live-map history-route-map" aria-label={`Route for ${selected.name}'s selected work session`} /><div className="route-map-legend" aria-label="Route map legend"><span><i className="start">S</i>Session start</span><span><i className="end">E</i>Latest point</span><span><b />Validated path</span></div><p className="route-evidence-note">This map contains only the selected check-in session. {selectedWorkSession?.status === "OPEN" ? "New movement is recovered every 5 seconds even if the live socket reconnects." : "This completed route remains fixed."} Suspicious or impossible-speed records are excluded.{routeSampled ? " Dense routes are evenly simplified for a fast map while the full checkpoint history remains available below." : ""}</p></> : <StatePanel title={selectedWorkSession ? "No validated route in this session" : "No work session selected"} detail={selectedWorkSession ? "The session is preserved in history, but it has no approved movement point to map." : "Choose an active or completed work session below."} />}</section>
          </div>
          {has(actor, ENTERPRISE_PERMISSIONS.locationHistory) && <section className="movement-section work-session-history" aria-label={`${selected.name} work-session history`}>
            <div className="movement-section-head"><div><span className="eyebrow">WORK SESSION HISTORY</span><h4>Choose one route</h4></div><small>{sessionPagination.total} session{sessionPagination.total === 1 ? "" : "s"} · never combined</small></div>
            <form className="work-session-filter" onSubmit={applySessionFilters}>
              <label>From<input type="date" value={sessionFilters.from} onChange={(event) => setSessionFilters((current) => ({ ...current, from: event.target.value }))} /></label>
              <label>To<input type="date" value={sessionFilters.to} onChange={(event) => setSessionFilters((current) => ({ ...current, to: event.target.value }))} /></label>
              <label>Status<select value={sessionFilters.status} onChange={(event) => setSessionFilters((current) => ({ ...current, status: event.target.value }))}><option value="ALL">All statuses</option><option value="OPEN">Active</option><option value="CLOSED">Completed</option></select></label>
              <button className="secondary-button" type="submit" disabled={historyLoading}>{historyLoading ? "Loading…" : "Apply"}</button>
            </form>
            {trackingSessions.length ? <div className="work-session-grid">{trackingSessions.map((session) => <button type="button" className={`work-session-card${selectedWorkSession?.id === session.id ? " selected" : ""}${session.status === "OPEN" ? " active" : ""}`} key={session.id} aria-pressed={selectedWorkSession?.id === session.id} onClick={() => void selectWorkSession(session)}>
              <span className="work-session-icon"><Route size={18} /></span>
              <span className="work-session-copy"><strong>{session.status === "OPEN" ? "Active work session" : `Session · ${session.date}`}</strong><small>{dateTime(session.checkInTime)} → {session.checkOutTime ? dateTime(session.checkOutTime) : "Now"}</small><span>{workDurationLabel(session.workingDurationMinutes)} · {session.pointCount} recorded point{session.pointCount === 1 ? "" : "s"}{session.locationOffMinutes ? ` · Location off ${session.locationOffMinutes} min` : ""}</span></span>
              <span className={`work-session-state ${session.status.toLowerCase()}`}>{session.status === "OPEN" ? "LIVE" : session.closureType === "AUTO_CLOSED" ? "AUTO CLOSED" : session.closureType === "DEVICE_SWITCH" ? "DEVICE SWITCHED" : session.closureType === "LOCATION_OFF" ? "LOCATION OFF" : "COMPLETED"}</span>
            </button>)}</div> : <StatePanel title="No work sessions in this range" detail="Adjust the date or status filter to review another check-in session." />}
            <Pager pagination={sessionPagination} onPage={(page) => selected && void loadSessions(selected, page, sessionFilters, true)} noun="sessions" />
          </section>}
          {selected.deviceReliability && <section className="movement-section device-reliability-detail" aria-label={`${selected.name} device reliability`}>
            <div className="movement-section-head"><div><span className="eyebrow">DEVICE RELIABILITY</span><h4>Current readiness</h4></div><span className={`reliability-score ${selected.deviceReliability.status.toLowerCase()}`}>{selected.deviceReliability.score}/100 · {selected.deviceReliability.status}</span></div>
            <div className="reliability-detail-summary"><div><strong>{selected.deviceReliability.summary}</strong><small>{selected.device?.manufacturer || "Android"}{selected.device?.modelName ? ` ${selected.device.modelName}` : ""}{selected.device?.osVersion ? ` · Android ${selected.device.osVersion}` : ""}</small></div><button className="secondary-button" onClick={() => void runDeviceDiagnostic(selected)} disabled={diagnosticEmployeeId === selected.id}><RefreshCw size={15} className={diagnosticEmployeeId === selected.id ? "spin" : ""} />{diagnosticEmployeeId === selected.id ? "Checking…" : "Run evidence check"}</button></div>
            <div className="reliability-check-grid">{selected.deviceReliability.checks.map((item) => <article className={item.state.toLowerCase()} key={item.key}>{item.state === "PASS" ? <CheckCircle2 size={16} /> : item.state === "FAIL" ? <CircleAlert size={16} /> : item.state === "WARN" ? <Activity size={16} /> : <ShieldCheck size={16} />}<span><strong>{item.label}</strong><small>{item.detail}</small></span></article>)}</div>
            {selected.deviceReliability.recommendations.length > 0 && <div className="reliability-guidance"><strong>Recommended recovery</strong>{selected.deviceReliability.recommendations.map((recommendation) => <p key={recommendation}>{recommendation}</p>)}</div>}
          </section>}
          <DetailGrid rows={[["Attendance", selected.attendance ? `Checked in · ${selected.attendance.workingDurationMinutes} active minutes` : "Checked out"], ["Signal diagnosis", selected.trackingDiagnostics?.reason || "Awaiting device evidence"], ["Captured on device", selected.trackingDiagnostics?.capturedAt ? dateTime(selected.trackingDiagnostics.capturedAt) : "—"], ["Received by server", selected.trackingDiagnostics?.receivedAt ? dateTime(selected.trackingDiagnostics.receivedAt) : "—"], ["Position confidence", selected.trackingDiagnostics?.quality ? `${selected.trackingDiagnostics.quality} · ±${Math.round(selected.lastLocation?.accuracy || 0)}m` : "—"], ["Sequence / pending", `${selected.trackingDiagnostics?.sequenceNumber ?? "—"} · ${selected.trackingDiagnostics?.queueDepth ?? 0} queued`], ["Work area", selected.currentPlace?.area || selected.currentPlace?.label || selected.location || "Not resolved"], ["Exact coordinates", selected.lastLocation ? `${selected.lastLocation.latitude.toFixed(6)}, ${selected.lastLocation.longitude.toFixed(6)}` : "—"], ["Device", `${selected.device?.platform || "Not reported"}${selected.device?.appVersion ? ` · app ${selected.device.appVersion}` : ""}`], ["Battery", selected.device?.batteryLevelPercent == null ? "Not reported" : `${Math.round(selected.device.batteryLevelPercent)}%${selected.device.powerSaveMode ? " · power saver" : ""}`], ["Work service", selected.device?.serviceRunning == null ? "Not reported" : selected.device.serviceRunning ? "Running" : "Stopped"], ["Background readiness", selected.device?.backgroundRestricted ? "Restricted by Android" : selected.device?.batteryOptimizationExempt === false ? "Battery optimization active" : selected.device?.backgroundPermission ? "Ready" : "Needs attention"]]} />
          {selectedWorkSession && has(actor, ENTERPRISE_PERMISSIONS.locationHistory) && <section className="movement-section movement-filter-section"><div className="movement-section-head"><div><span className="eyebrow">SESSION EVIDENCE</span><h4>Filter checkpoint details</h4></div><small>The movement map always keeps this session’s complete validated route</small></div><form className="history-filter movement-filter session-event-filter" onSubmit={applyEventFilter}>
            <label>Event type<select value={eventFilter} onChange={(event) => setEventFilter(event.target.value)}><option value="ALL">All events</option><option value="ATTENDANCE_CHECKIN">Check in</option><option value="VISIT_START">Visit started</option><option value="VISIT_END">Visit completed</option><option value="CATALOG_DISTRIBUTED">Catalog delivered</option><option value="FOLLOWUP_LOGGED">Follow-up logged</option><option value="TASK_COMPLETED">Task completed</option><option value="MANUAL_PING">Manual update</option><option value="HEARTBEAT">Background update</option><option value="ATTENDANCE_CHECKOUT">Check out</option></select></label>
            <button className="secondary-button" type="submit" disabled={historyLoading}>{historyLoading ? "Loading…" : "Apply to timeline"}</button>
          </form></section>}
          {daySummary && <div className="checkpoint-summary movement-summary" aria-label="Movement day summary"><div><span>Clients</span><strong>{daySummary.clientsVisited}</strong></div><div><span>Verified</span><strong>{daySummary.verifiedVisits}</strong></div><div><span>Distance</span><strong>{daySummary.totalDistanceKm} km</strong></div><div><span>Coverage gaps</span><strong>{daySummary.unaccountedHours}h</strong></div></div>}
          {dwellSegments.length > 0 && <section className="movement-section dwell-section"><div className="movement-section-head"><div><span className="eyebrow">FIELD STOPS</span><h4>Detected stays</h4></div><small>{dwellSegments.length} stationary work period{dwellSegments.length === 1 ? "" : "s"}</small></div><div className="dwell-grid">{dwellSegments.map((segment) => <article key={segment.id}><div><strong>{segment.durationMinutes} min stay</strong><span className={`quality-chip ${segment.confidence.toLowerCase()}`}>{segment.confidence}</span></div><p>{dateTime(segment.arrivalAt)}–{dateTime(segment.departureAt)}</p><small>{segment.sampleCount} samples · estimated radius ±{segment.radiusMeters}m</small><a href={`https://www.google.com/maps?q=${segment.latitude},${segment.longitude}`} target="_blank" rel="noreferrer">Open stop on map</a></article>)}</div></section>}
          <section className="movement-section timeline-section"><div className="movement-section-head"><div><span className="eyebrow">ACTIVITY TIMELINE</span><h4>Checkpoint details</h4></div><small>{timelineEntries.length} events · newest first</small></div>{timelineEntries.length ? <><div className="timeline-list checkpoint-timeline">{visibleTimelineEntries.map((entry) => entry.kind === "gap"
            ? <div className="timeline-entry checkpoint-gap" key={entry.key}><span /><div><strong>Signal coverage gap</strong><p>{dateTime(entry.gap.from)}–{dateTime(entry.gap.to)} · {entry.gap.hours} hour gap</p><small>No stored evidence point is available for this active-hour bucket.</small></div></div>
            : (() => { const point = entry.point; const label = point.place?.formatted || point.place?.placeName || point.clientName || `Coordinate ${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)}`; return <div className="timeline-entry" key={entry.key}><span /><div><strong>{point.source.replaceAll("_", " ")}</strong><p>{label} · ±{Math.round(point.accuracy)}m</p><small>{dateTime(point.capturedAt)} · <b className={`verification-chip ${(point.verification || "UNVERIFIED").toLowerCase()}`}>{point.verification || "UNVERIFIED"}</b>{point.quality ? ` · ${point.quality} confidence` : ""}{point.offlineSync ? " · Recovered offline" : ""}{point.sequenceNumber ? ` · #${point.sequenceNumber}` : ""}{point.distanceToClientMeters != null ? ` · ${point.distanceToClientMeters}m from client` : ""}</small>{point.reason && <em>Review note: {point.reason}</em>}</div></div>; })())}</div><Pager pagination={{ page: safeTimelinePage, limit: timelineLimit, total: timelineEntries.length, totalPages: timelineTotalPages }} onPage={setTimelinePage} noun="events" /></> : <StatePanel title="No checkpoint history" detail="History appears after an approved work event or scheduled background update." />}</section>
          {selectedWorkSession && <Pager pagination={historyPagination} onPage={(page) => selected && void loadSessionRoute(selected, selectedWorkSession.id, page, eventFilter)} noun="checkpoints" />}
        </div>
      </aside>}
    </div>
    {checkedInDevices.length > 0 && <section className="enterprise-panel device-reliability-center" aria-label="Checked-in device reliability center">
      <header><div><span className="eyebrow">DEVICE RELIABILITY CENTER</span><h3>Checked-in device readiness</h3><p>Server-evaluated evidence for delivery, permissions, service, battery policy, queue health and required app build.</p></div><div className="reliability-center-summary"><span><CheckCircle2 size={15} />{checkedInDevices.filter((employee) => employee.deviceReliability?.status === "HEALTHY").length} healthy</span><span><Activity size={15} />{checkedInDevices.filter((employee) => employee.deviceReliability?.status === "RECOVERING").length} recovering</span><span><CircleAlert size={15} />{checkedInDevices.filter((employee) => employee.deviceReliability && !["HEALTHY", "RECOVERING"].includes(employee.deviceReliability.status)).length} attention</span></div></header>
      <div className="reliability-device-grid">{checkedInDevices.map((employee) => { const reliability = employee.deviceReliability; return <article key={employee.id} className={`reliability-device-card ${(reliability?.status || "attention").toLowerCase()}`}><div className="reliability-device-head"><Avatar name={employee.name} photoKey={employee.photoKey} small /><span><strong>{employee.name}</strong><small>{employee.employeeId} · {employee.device?.manufacturer || employee.device?.platform || "Device not reported"}</small></span><b>{reliability?.score ?? 0}</b></div><div className="reliability-device-facts"><span><Smartphone size={14} />Build {employee.device?.buildNumber ?? "—"}{reliability?.appUpdateRequired ? " · update required" : ""}</span><span>{employee.device?.serviceRunning === false ? <WifiOff size={14} /> : <Signal size={14} />}{employee.trackingDiagnostics?.reason || "Awaiting evidence"}</span><span><BatteryCharging size={14} />{employee.device?.batteryLevelPercent == null ? "Battery not reported" : `${Math.round(employee.device.batteryLevelPercent)}%${employee.device.powerSaveMode ? " · saver" : ""}`}</span></div><button className="text-button" onClick={() => void openHistory(employee)}>Open full diagnostics</button></article>; })}</div>
    </section>}
    <section className="enterprise-panel tracking-incident-center" aria-label="Tracking incident and recovery center">
      <header className="incident-center-head"><div><span className="eyebrow">INCIDENT & RECOVERY CENTER</span><h3>Evidence-led operational review</h3><p>Interruptions stay open until a healthy authenticated device signal returns. Acknowledgement records review; it never hides or manually clears evidence.</p></div><div className="incident-filter-tabs" aria-label="Incident status filter"><button className={incidentFilter === "ACTIVE" ? "active" : ""} onClick={() => setIncidentFilter("ACTIVE")}>Active</button><button className={incidentFilter === "RECOVERED" ? "active" : ""} onClick={() => setIncidentFilter("RECOVERED")}>Recovered</button><button className={incidentFilter === "ALL" ? "active" : ""} onClick={() => setIncidentFilter("ALL")}>All</button></div></header>
      <div className="incident-summary-grid"><article><CircleAlert size={17} /><span><small>Open</small><strong>{incidentSummary.open}</strong></span></article><article><ShieldCheck size={17} /><span><small>Acknowledged</small><strong>{incidentSummary.acknowledged}</strong></span></article><article><Activity size={17} /><span><small>Response overdue</small><strong>{incidentSummary.overdue}</strong></span></article><article><CheckCircle2 size={17} /><span><small>Recovered today</small><strong>{incidentSummary.recoveredToday}</strong></span></article></div>
      {incidents.length === 0 ? <StatePanel title={incidentFilter === "ACTIVE" ? "No active tracking incidents" : "No incidents in this view"} detail={incidentFilter === "ACTIVE" ? "Checked-in devices are not reporting an unresolved interruption." : "Change the filter or wait for a recorded recovery event."} /> : <div className="incident-list">{incidents.map((incident) => { const employee = employeeForIncident(incident); const employeeName = incident.employee?.name || employee?.name || incident.employeeId; const employeeCode = incident.employee?.employeeId || employee?.employeeId || "Employee"; return <article className={`incident-card ${incident.status.toLowerCase()} ${incident.severity.toLowerCase()}`} key={incident.id}><div className="incident-card-identity"><Avatar name={employeeName} photoKey={incident.employee?.photoKey || employee?.photoKey || null} small /><span><strong>{employeeName}</strong><small>{employeeCode} · {incident.type.toLowerCase().replaceAll("_", " ")}</small></span><b>{incident.status}</b></div><div className="incident-card-copy"><strong>{incident.title}</strong><p>{incident.summary}</p><small>{incidentEvidenceSummary(incident)}</small></div><div className="incident-card-meta"><span><Clock3 size={13} />Started {dateTime(incident.startedAt)}</span><span><RefreshCw size={13} />Evidence {dateTime(incident.lastObservedAt)}</span>{incident.escalatedAt && <span className="escalated"><CircleAlert size={13} />Escalated {dateTime(incident.escalatedAt)}</span>}{incident.recoveredAt && <span className="recovered"><CheckCircle2 size={13} />Recovered {dateTime(incident.recoveredAt)}</span>}</div><div className="incident-card-actions">{employee && <button className="text-button" onClick={() => void openHistory(employee)}>Open employee evidence</button>}{incident.status === "OPEN" && <button className="secondary-button" disabled={acknowledgingIncidentId === incident.id} onClick={() => void acknowledgeIncident(incident)}>{acknowledgingIncidentId === incident.id ? "Recording…" : "Acknowledge"}</button>}{incident.status === "ACKNOWLEDGED" && <small>{incident.acknowledgementNote || "Operational review recorded."}</small>}{incident.status === "RECOVERED" && <small>{incident.recoveryEvidence?.reason === "WORK_SESSION_CLOSED" ? "Closed automatically when the work session ended." : "Closed automatically from healthy device evidence."}</small>}</div></article>; })}</div>}
    </section>
  </PageShell>;
}
