"use client";

import { LocateFixed, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ModuleProps } from "./contracts";
import { ENTERPRISE_PERMISSIONS } from "./contracts";
import { has } from "./shared";

export function ActiveBrowserTracker({ actor, api }: ModuleProps) {
  type Tracking = { id: string; intervalSeconds: number; minimumMovementMeters: number; status: string };
  const watchIdRef = useRef<number | null>(null);
  const trackingRef = useRef<Tracking | null>(null);
  const warnedRef = useRef(false);
  const collapseTimerRef = useRef<number | null>(null);
  const [waitingForLocation, setWaitingForLocation] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const sessionWarningKey = "harrington-location-warning-shown";

  const clearWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
  }, []);

  // Continuous tracking: every position change the device reports is sent as a
  // checkpoint. The server decides what to persist (movement filter), so we do
  // not gate on tab visibility here — tracking continues while the page is alive,
  // including a backgrounded tab (subject to the browser's own throttling).
  const handlePosition = useCallback(async (position: GeolocationPosition) => {
    const tracking = trackingRef.current;
    if (!tracking) return;
    warnedRef.current = false;
    setWaitingForLocation(false);
    setExpanded(false);
    const { response } = await api("/api/locations/checkpoint", {
      method: "POST",
      body: JSON.stringify({
        source: "HEARTBEAT",
        trackingSessionId: tracking.id,
        location: {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          capturedAt: new Date(position.timestamp).toISOString(),
          positionSource: position.coords.accuracy <= 100 ? "gps" : "network",
          foreground: document.visibilityState === "visible",
        },
      }),
    });
    if (response.status === 403 || response.status === 409) {
      trackingRef.current = null;
      clearWatch();
    }
  }, [api, clearWatch]);

  const handleError = useCallback(() => {
    if (!warnedRef.current) {
      warnedRef.current = true;
      setWaitingForLocation(true);
      const alreadyShown = window.sessionStorage.getItem(sessionWarningKey) === "true";
      setExpanded(!alreadyShown);
      window.sessionStorage.setItem(sessionWarningKey, "true");
      if (collapseTimerRef.current !== null) window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = window.setTimeout(() => setExpanded(false), 8_000);
    }
  }, []);

  const startWatch = useCallback(() => {
    if (!navigator.geolocation || watchIdRef.current !== null) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => { void handlePosition(position); },
      handleError,
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
  }, [handlePosition, handleError]);

  const sync = useCallback(async () => {
    clearWatch();
    trackingRef.current = null;
    if (!has(actor, ENTERPRISE_PERMISSIONS.attendanceView) || !has(actor, ENTERPRISE_PERMISSIONS.attendanceCheckin)) return;
    const { response, data } = await api("/api/attendance?page=1&limit=1");
    if (!response.ok) return;
    const tracking = (data.tracking as Tracking | null) || null;
    if (!tracking || tracking.status !== "ACTIVE") return;
    trackingRef.current = tracking;
    startWatch();
  }, [actor, api, clearWatch, startWatch]);

  const retryLocation = useCallback(() => {
    warnedRef.current = false;
    setWaitingForLocation(false);
    setExpanded(false);
    clearWatch();
    startWatch();
  }, [clearWatch, startWatch]);

  useEffect(() => {
    const onAttendanceChange = () => { void sync(); };
    window.addEventListener("harrington:attendance-change", onAttendanceChange);
    void sync();
    return () => {
      window.removeEventListener("harrington:attendance-change", onAttendanceChange);
      clearWatch();
      if (collapseTimerRef.current !== null) window.clearTimeout(collapseTimerRef.current);
      trackingRef.current = null;
    };
  }, [clearWatch, sync]);

  if (!waitingForLocation) return null;
  if (!expanded) {
    return <button className="tracking-status-chip" type="button" onClick={() => setExpanded(true)} aria-label="Location tracking needs attention. Show details."><LocateFixed size={18} />Location access</button>;
  }
  return <aside className="tracking-inline-banner" role="status" aria-live="polite">
    <LocateFixed size={20} aria-hidden="true" />
    <div><strong>Location access needed for live tracking</strong><p>While you are checked in, your location is tracked continuously and recorded each time you move.</p></div>
    <button className="secondary-button" type="button" onClick={retryLocation}>Try again</button>
    <button className="icon-button" type="button" aria-label="Collapse location tracking notice" onClick={() => setExpanded(false)}><X size={18} /></button>
  </aside>;
}
