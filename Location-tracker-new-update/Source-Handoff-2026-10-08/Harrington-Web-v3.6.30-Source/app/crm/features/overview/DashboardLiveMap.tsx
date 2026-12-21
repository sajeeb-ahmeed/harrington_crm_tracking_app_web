"use client";
import { LocateFixed, RefreshCw, UsersRound } from "lucide-react";
import { io } from "socket.io-client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Api } from "../../enterprise";
import { isNewerPosition } from "../../enterprise/location-workspace-model";
import { businessTimeZone } from "../../enterprise/shared";
import { Avatar } from "../../components/primitives";
import { displayDesignation, displayRole } from "../../utils/formatters";
import { googleMapsConfigured, renderGooglePointMap, type GoogleMapHandle, type GoogleMapViewport } from "@/lib/google-maps-client";
import { leafletMapHandle } from "../../utils/map-viewport";
import { reportClientPerformance } from "../../performance-client";
type LocationEmployee = {
  id: string;
  name: string;
  employeeId: string;
  role: string;
  photoKey: string | null;
  designation?: string;
  currentZone?: { id: string; name: string } | null;
  currentPlace?: { label: string; address?: string | null; street?: string | null; area?: string | null; city?: string | null; source: string; precise: boolean } | null;
  attendance?: { id: string; status: "OPEN"; checkInTime: string; workingDurationMinutes: number } | null;
  trackingHealth?: "live" | "delayed" | "stale" | "offline" | "permission_denied" | "gps_disabled" | "checked_out";
  device?: { platform: string; backgroundPermission: boolean; locationServicesEnabled: boolean; lastSeenAt: string } | null;
  lastLocation?: {
    id?: string;
    source: string;
    latitude: number;
    longitude: number;
    accuracy: number;
    capturedAt: string;
  } | null;
};

type Geofence = { id: string; name: string; latitude: number; longitude: number; radiusMeters: number };
type LocationUpdate = { employeeId: string; cursor?: string; latest?: NonNullable<LocationEmployee["lastLocation"]>; latitude?: number; longitude?: number; accuracy?: number; capturedAt?: string; source?: string };
type ZoneUpdate = { employeeId: string; zone: { id: string; name: string } | null };
type LoadState = "idle" | "loading" | "ready" | "error";

const locationAgeMs = (location?: LocationEmployee["lastLocation"]) =>
  location ? Date.now() - new Date(location.capturedAt).getTime() : Number.POSITIVE_INFINITY;

const isLiveLocation = (employee: LocationEmployee) =>
  employee.trackingHealth === "live" && locationAgeMs(employee.lastLocation) <= 2 * 60_000;

const locationTime = (value?: string) =>
  value
    ? new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: businessTimeZone(),
      }).format(new Date(value))
    : "Not recorded";

// Full date + time, used as the precise value behind the compact label.
const locationStamp = (value?: string) =>
  value
    ? new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: businessTimeZone(),
      }).format(new Date(value))
    : "Not recorded";

// A bare clock time makes a weeks-old point read as current, so anything that is
// not a live fix is labelled by its age instead of its time.
const locationAge = (value?: string) => {
  if (!value) return "Not yet tracked";
  const elapsed = Date.now() - new Date(value).getTime();
  if (elapsed <= 5 * 60_000) return locationTime(value);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
};

const sourceLabel = (value?: string) =>
  value ? value.replaceAll("_", " ").toLowerCase() : "No position";

const nameParts = (value: string) => value.trim().split(/\s+/).filter(Boolean);
const shortName = (value: string) => {
  const parts = nameParts(value);
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : parts[0] || "Employee";
};
const currentPlaceText = (place?: LocationEmployee["currentPlace"]) =>
  place ? (place.precise ? place.label : `Near ${place.label}`) : "Place not resolved";

const markerInitials = (value: string) =>
  [nameParts(value)[0], nameParts(value).at(-1)]
    .filter((part): part is string => Boolean(part))
    .map((part) => part[0]?.toUpperCase())
    .join("") || "TM";

const workDuration = (minutes = 0) => {
  const safe = Math.max(0, Math.floor(minutes));
  return `${Math.floor(safe / 60)}h ${safe % 60}m`;
};

const healthLabel = (value?: LocationEmployee["trackingHealth"], checkedIn = false) => {
  if (!checkedIn || value === "checked_out") return "Checked out";
  return ({
    live: "Live location",
    delayed: "Sync delayed",
    stale: "Location update overdue",
    offline: "No recent sync",
    permission_denied: "Location not allowed",
    gps_disabled: "Location is off",
  } as Record<string, string>)[value || ""] || "Awaiting first location";
};

export function DashboardLiveMap({
  api,
  enabled,
  onOpenLocations,
}: {
  api: Api;
  enabled: boolean;
  onOpenLocations: () => void;
}) {
  const [employees, setEmployees] = useState<LocationEmployee[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [connection, setConnection] = useState<"connecting" | "live" | "offline">("connecting");
  const [state, setState] = useState<LoadState>(enabled ? "idle" : "error");
  const [message, setMessage] = useState(
    enabled
      ? ""
      : "Your role does not include access to employee location data.",
  );
  const mapNode = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GoogleMapHandle | null>(null);
  const mapViewportRef = useRef<GoogleMapViewport | null>(null);
  const syncCursorRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    setState("loading");
    setMessage("");
    let timeoutId: number | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error("Location data took too long to respond.")),
          12_000,
        );
      });
      const { response, data } = await Promise.race([
        api("/api/locations?mode=current&audit=true"),
        timeout,
      ]);
      if (!response.ok) {
        throw new Error(String(data.error || "Location data is unavailable."));
      }
      setEmployees((data.employees as LocationEmployee[]) || []);
      setGeofences((data.geofences as Geofence[]) || []);
      syncCursorRef.current = typeof data.syncCursor === "string" ? data.syncCursor : new Date().toISOString();
      setState("ready");
    } catch (error) {
      setState("error");
      setMessage(
        error instanceof Error
          ? error.message
          : "Location data is unavailable.",
      );
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    }
  }, [api, enabled]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    const socket = io({ path: "/socket.io", transports: ["websocket", "polling"] });
    const applyUpdate = (update: LocationUpdate) => {
      if (update.cursor) syncCursorRef.current = update.cursor;
      const latest = update.latest ?? (
        Number.isFinite(update.latitude) && Number.isFinite(update.longitude) && update.capturedAt
          ? {
              id: `live-${update.employeeId}-${update.capturedAt}`,
              latitude: Number(update.latitude),
              longitude: Number(update.longitude),
              accuracy: Number(update.accuracy ?? 0),
              capturedAt: update.capturedAt,
              source: update.source ?? "HEARTBEAT",
            }
          : null
      );
      if (!latest) return;
      setEmployees((current) => current.map((employee) => {
        if (employee.id !== update.employeeId || !isNewerPosition(latest, employee.lastLocation)) return employee;
        const ageMs = Date.now() - new Date(latest.capturedAt).getTime();
        const trackingHealth = !employee.attendance
          ? employee.trackingHealth
          : ageMs <= 2 * 60_000
            ? "live"
            : ageMs <= 5 * 60_000 ? "delayed" : "stale";
        return { ...employee, lastLocation: latest, trackingHealth };
      }));
    };
    const recoverDelta = async () => {
      const since = syncCursorRef.current;
      if (!since) return;
      const { response, data } = await api(`/api/locations/delta?since=${encodeURIComponent(since)}`);
      if (!response.ok) return;
      if (data.requiresRosterRefresh) {
        await load();
        return;
      }
      ((data.updates as LocationUpdate[]) || []).forEach(applyUpdate);
      if (typeof data.cursor === "string") syncCursorRef.current = data.cursor;
    };
    socket.on("connect", () => {
      setConnection("live");
      void recoverDelta();
    });
    socket.on("disconnect", () => setConnection("offline"));
    socket.on("connect_error", () => setConnection("offline"));
    socket.on("location:update", applyUpdate);
    socket.on("location:zone", (update: ZoneUpdate) => {
      setEmployees((current) => current.map((employee) =>
        employee.id === update.employeeId ? { ...employee, currentZone: update.zone } : employee,
      ));
    });
    socket.on("attendance:update", () => {
      void load();
    });
    let deltaBusy = false; // Safety net for a stalled socket or new employees: pull missed movements every 10 s.
    const deltaTimer = window.setInterval(() => { if (!deltaBusy && document.visibilityState === "visible") { deltaBusy = true; void recoverDelta().catch(() => undefined).finally(() => { deltaBusy = false; }); } }, 10_000);
    return () => { window.clearInterval(deltaTimer); socket.disconnect(); };
  }, [api, enabled, load]);

  useEffect(() => {
    let cancelled = false;
    if (state !== "ready" || !mapNode.current) return;
    const savedViewport = mapViewportRef.current;
    const preserveAndRemoveMap = () => {
      const viewport = mapRef.current?.getViewport();
      if (viewport) mapViewportRef.current = viewport;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    if (googleMapsConfigured) {
      const tracked = employees.filter((employee) => employee.attendance && employee.lastLocation);
      void renderGooglePointMap(mapNode.current, tracked.map((employee) => ({
        latitude: employee.lastLocation!.latitude,
        longitude: employee.lastLocation!.longitude,
        title: employee.name,
        detail: `${healthLabel(employee.trackingHealth, Boolean(employee.attendance))} · ${locationStamp(employee.lastLocation!.capturedAt)} · ±${Math.round(employee.lastLocation!.accuracy)}m`,
        live: isLiveLocation(employee),
        photoUrl: employee.photoKey ? `/api/photos?key=${encodeURIComponent(employee.photoKey)}` : null,
        placeLabel: currentPlaceText(employee.currentPlace),
      })), tracked.length > 1 ? 10 : 12, savedViewport).then((map) => { if (cancelled) map.remove(); else mapRef.current = map; }).catch(() => undefined);
      return () => { cancelled = true; preserveAndRemoveMap(); };
    }
    void import("leaflet").then((leaflet) => {
      if (cancelled || !mapNode.current) return;
      mapRef.current?.remove();
      // This is a live operational layer: historical/checked-out coordinates
      // belong in the authorized Location history view, never on the live map.
      // Active sessions with stale points remain visible but are clearly muted.
      const tracked = employees.filter((employee) => employee.attendance && employee.lastLocation);
      const center: [number, number] = tracked[0]?.lastLocation
        ? [
            tracked[0].lastLocation.latitude,
            tracked[0].lastLocation.longitude,
          ]
        : [23.8103, 90.4125];
      const map = leaflet
        .map(mapNode.current, {
          attributionControl: true,
          fadeAnimation: false,
          inertia: false,
          markerZoomAnimation: false,
          scrollWheelZoom: false,
          zoomAnimation: false,
          zoomControl: false,
        })
        .setView(savedViewport?.center ?? center, savedViewport?.zoom ?? (tracked.length > 1 ? 10 : 12));
      const tiles = leaflet
        .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          maxZoom: 19,
        })
        .addTo(map);
      tiles.on("tileerror", () => reportClientPerformance("MAP_FAILURE", "dashboard-live-map-tile", "A dashboard map tile could not be loaded."));
      leaflet.control.zoom({ position: "bottomright" }).addTo(map);
      const bounds: [number, number][] = [];
      geofences.forEach((geofence) => {
        bounds.push([geofence.latitude, geofence.longitude]);
        const popup = document.createElement("div");
        const title = document.createElement("strong");
        const detail = document.createElement("span");
        title.textContent = geofence.name;
        detail.textContent = ` · ${Math.round(geofence.radiusMeters)}m work zone`;
        popup.append(title, detail);
        leaflet.circle([geofence.latitude, geofence.longitude], {
          color: "#16815D",
          fillColor: "#16815D",
          fillOpacity: 0.08,
          radius: geofence.radiusMeters,
          weight: 2,
        }).addTo(map).bindPopup(popup);
      });
      tracked.forEach((employee, markerIndex) => {
        const point = employee.lastLocation!;
        bounds.push([point.latitude, point.longitude]);
        const markerNode = document.createElement("div");
        const labelToLeft = markerIndex % 2 === 1;
        const nearAnotherMarker = tracked
          .slice(0, markerIndex)
          .some((candidate) => {
            const other = candidate.lastLocation!;
            return (
              Math.abs(other.latitude - point.latitude) < 0.004 &&
              Math.abs(other.longitude - point.longitude) < 0.004
            );
          });
        const isLive = isLiveLocation(employee);
        markerNode.className = `employee-map-marker${labelToLeft ? " label-left" : ""}${nearAnotherMarker ? " nearby-offset" : ""}${isLive ? "" : " stale"}`;
        markerNode.setAttribute(
          "aria-label",
          `${employee.name}, ${currentPlaceText(employee.currentPlace)}, ${isLive ? "live position" : "last known position"} captured ${locationStamp(point.capturedAt)}`,
        );
        const markerAvatar = document.createElement("span");
        markerAvatar.className = "employee-map-avatar";
        const markerFallback = document.createElement("span");
        markerFallback.className = "employee-map-initials";
        markerFallback.textContent = markerInitials(employee.name);
        markerAvatar.append(markerFallback);
        const markerPhotoUrl = employee.photoKey
          ? `/api/photos?key=${encodeURIComponent(employee.photoKey)}`
          : "";
        if (markerPhotoUrl) {
          const photo = document.createElement("img");
          photo.src = markerPhotoUrl;
          photo.alt = "";
          photo.addEventListener("error", () => photo.remove(), { once: true });
          markerAvatar.append(photo);
        }
        const markerCopy = document.createElement("span");
        markerCopy.className = "employee-map-copy";
        const markerLabel = document.createElement("span");
        markerLabel.className = "employee-map-name";
        markerLabel.textContent = shortName(employee.name);
        const markerPlace = document.createElement("span");
        markerPlace.className = "employee-map-place";
        markerPlace.textContent = currentPlaceText(employee.currentPlace);
        markerCopy.append(markerLabel, markerPlace);
        markerNode.append(markerAvatar, markerCopy);
        const markerIcon = leaflet.divIcon({
          html: markerNode,
          className: "employee-map-marker-shell",
          iconSize: [156, nearAnotherMarker ? 68 : 44],
          iconAnchor: [labelToLeft ? 136 : 20, nearAnotherMarker ? 64 : 22],
          popupAnchor: [0, nearAnotherMarker ? -66 : -24],
        });
        const popup = document.createElement("div");
        const popupTitle = document.createElement("strong");
        const popupPlace = document.createElement("span");
        const popupSource = document.createElement("span");
        const popupTime = document.createElement("span");
        popupTitle.textContent = employee.name;
        popupPlace.textContent = currentPlaceText(employee.currentPlace);
        popupSource.textContent = `${sourceLabel(point.source)}${isLive ? "" : " · last known"}`;
        popupTime.textContent = locationStamp(point.capturedAt);
        popup.append(popupTitle, document.createElement("br"), popupPlace, document.createElement("br"), popupSource, document.createElement("br"), popupTime);
        leaflet
          .marker([point.latitude, point.longitude], {
            icon: markerIcon,
            keyboard: true,
            riseOnHover: true,
            title: `${employee.name} · ${locationAge(point.capturedAt)} · ${locationStamp(point.capturedAt)}`,
            alt: `${employee.name} location`,
          })
          .addTo(map)
          .bindPopup(popup);
      });
      if (!savedViewport && bounds.length > 1) {
        map.fitBounds(bounds, { padding: [42, 42], maxZoom: 13 });
      }
      mapRef.current = leafletMapHandle(map, 80);
    });
    return () => {
      cancelled = true;
      preserveAndRemoveMap();
    };
  }, [employees, geofences, state]);

  const tracked = employees.filter(isLiveLocation);
  const checkedIn = employees.filter((employee) => employee.attendance);
  const syncAttention = checkedIn.filter((employee) => !isLiveLocation(employee));
  const attentionBreakdown = Object.entries(syncAttention.reduce<Record<string, number>>((counts, employee) => {
    const label = employee.trackingHealth === "live" ? "update overdue" : healthLabel(employee.trackingHealth, true).toLowerCase();
    counts[label] = (counts[label] || 0) + 1;
    return counts;
  }, {})).map(([label, count]) => `${count} ${label}`).join(" · ");
  const roster = employees
    .slice()
    .sort(
      (a, b) =>
        Number(Boolean(b.attendance)) - Number(Boolean(a.attendance)) ||
        (b.lastLocation ? new Date(b.lastLocation.capturedAt).getTime() : 0) -
          (a.lastLocation ? new Date(a.lastLocation.capturedAt).getTime() : 0) ||
        a.name.localeCompare(b.name),
    );

  return (
    <div className="dashboard-location">
      <div className="dashboard-map-wrap">
        {state === "ready" && (
          <div
            ref={mapNode}
            className="dashboard-map"
            aria-label="Authorized live employee location map"
          />
        )}
        {state === "loading" && (
          <div className="dashboard-map-state" role="status">
            <span className="skeleton-orbit" aria-hidden="true" />
            <strong>Preparing live field coverage</strong>
            <p>Loading authorized employee locations…</p>
          </div>
        )}
        {state === "error" && (
          <div className="dashboard-map-state error" role="alert">
            <LocateFixed size={24} aria-hidden="true" />
            <strong>Live locations unavailable</strong>
            <p>{message}</p>
            {enabled && (
              <button className="secondary-button" onClick={() => void load()}>
                <RefreshCw size={16} aria-hidden="true" />
                Retry
              </button>
            )}
          </div>
        )}
        {state === "ready" && (
          <div className="map-coverage-chip">
            <span className={`live-presence ${connection}`} aria-hidden="true" />
            <strong>{checkedIn.length}</strong>
            <span title={attentionBreakdown || undefined}>checked in · {tracked.length} live location{tracked.length === 1 ? "" : "s"}{syncAttention.length ? ` · ${syncAttention.length} attention: ${attentionBreakdown}` : " · all current"}</span>
          </div>
        )}
      </div>

      <aside className="dashboard-field-roster" aria-label="Live employee roster">
        <div className="field-roster-summary">
          <span className="summary-icon">
            <UsersRound size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>Live employee roster</strong>
            <span>{checkedIn.length} checked in · {tracked.length} live now · {geofences.length} work zone{geofences.length === 1 ? "" : "s"}</span>
          </div>
        </div>
        <div className="field-roster-list">
          {roster.map((employee) => (
            <div className="field-roster-row" key={employee.id}>
              <span className="field-roster-avatar">
                <Avatar name={employee.name} photoKey={employee.photoKey} small />
                <span className={`presence ${isLiveLocation(employee) ? "active" : ""}`} aria-hidden="true" />
              </span>
              <div>
                <strong>{employee.name}</strong>
                <span>{employee.lastLocation ? currentPlaceText(employee.currentPlace) : employee.currentZone?.name || displayDesignation(employee.designation) || displayRole(employee.role)}</span>
                {employee.attendance && <small>Checked in · {workDuration(employee.attendance.workingDurationMinutes)}</small>}
              </div>
              <small title={employee.lastLocation ? locationStamp(employee.lastLocation.capturedAt) : undefined}>
                {employee.lastLocation
                  ? `${healthLabel(employee.trackingHealth, Boolean(employee.attendance))} · ${locationAge(employee.lastLocation.capturedAt)} · ±${Math.round(employee.lastLocation.accuracy)}m`
                  : healthLabel(employee.trackingHealth, Boolean(employee.attendance))}
              </small>
            </div>
          ))}
          {state === "ready" && roster.length === 0 && (
            <p className="field-roster-empty">
              No authorized employees are available.
            </p>
          )}
        </div>
        <button className="field-roster-action" onClick={onOpenLocations}>
          Open live location
          <span aria-hidden="true">→</span>
        </button>
      </aside>
    </div>
  );
}
