"use client";

import { useCallback, useEffect, useRef } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import {
  googleMapsConfigured,
  renderGooglePointMap,
  renderGoogleRouteMap,
  type GoogleMapHandle,
  type GoogleMapViewport,
} from "@/lib/google-maps-client";
import { currentPlaceText, trackingStatusLabel, type LocationEmployee, type LocationPoint } from "../enterprise/location-workspace-model";
import { routeMarkerIndexes, routeTailStartIndex } from "../utils/location-map-clusters";
import { reportClientPerformance } from "../performance-client";

type LeafletRuntime = {
  map: LeafletMap;
  overlay: LayerGroup;
  didFit: boolean;
};

const escapeHtml = (value: string) => value.replace(/[&<>'"]/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "'": "&#39;",
  '"': "&quot;",
})[character] || character);

export function useEmployeeMovementMaps(selected: LocationEmployee | null, routePoints: LocationPoint[], historyMapScopeKey: string) {
  const selectedMapNode = useRef<HTMLDivElement | null>(null);
  const selectedGoogleMapRef = useRef<GoogleMapHandle | null>(null);
  const selectedLeafletRef = useRef<LeafletRuntime | null>(null);
  const selectedMapViewportRef = useRef<{ employeeId: string; viewport: GoogleMapViewport } | null>(null);
  const historyMapNode = useRef<HTMLDivElement | null>(null);
  const historyGoogleMapRef = useRef<GoogleMapHandle | null>(null);
  const historyLeafletRef = useRef<LeafletRuntime | null>(null);
  const historyMapViewportRef = useRef<{ scopeKey: string; viewport: GoogleMapViewport } | null>(null);
  const renderSelectedLeafletRef = useRef<() => void>(() => undefined);
  const renderHistoryLeafletRef = useRef<() => void>(() => undefined);
  const selectedRef = useRef(selected);
  const routePointsRef = useRef(routePoints);

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  useEffect(() => {
    routePointsRef.current = routePoints;
  }, [routePoints]);

  const resetAllMapViewports = useCallback(() => {
    selectedMapViewportRef.current = null;
    historyMapViewportRef.current = null;
  }, []);
  const resetHistoryMapViewport = useCallback(() => {
    historyMapViewportRef.current = null;
  }, []);
  const focusCurrentPosition = useCallback(() => {
    const point = selectedRef.current?.lastLocation;
    if (!point) return;
    selectedLeafletRef.current?.map.setView([point.latitude, point.longitude], 18, { animate: false });
    selectedGoogleMapRef.current?.focusPoint?.(point, 18);
  }, []);
  const fitSelectedRoute = useCallback(() => {
    const points = routePointsRef.current;
    if (!points.length) return;
    const coordinates = points.map((point) => [point.latitude, point.longitude] as [number, number]);
    const map = historyLeafletRef.current?.map;
    if (map) {
      if (coordinates.length === 1) map.setView(coordinates[0]!, 16, { animate: false });
      else map.fitBounds(coordinates, { padding: [28, 28], maxZoom: 16, animate: false });
    }
    historyGoogleMapRef.current?.fitPoints?.(points, 16);
  }, []);

  const selectedEmployeeId = selected?.id ?? "";
  useEffect(() => {
    if (googleMapsConfigured || !selectedEmployeeId || !selectedMapNode.current) return;
    let cancelled = false;
    void import("leaflet").then((leaflet) => {
      const currentSelected = selectedRef.current;
      if (cancelled || !selectedMapNode.current || !currentSelected?.lastLocation) return;
      const point = currentSelected.lastLocation;
      const saved = selectedMapViewportRef.current?.employeeId === selectedEmployeeId
        ? selectedMapViewportRef.current.viewport
        : null;
      const map = leaflet.map(selectedMapNode.current, { fadeAnimation: false, inertia: false, markerZoomAnimation: false, scrollWheelZoom: false, zoomAnimation: false })
        .setView(saved?.center ?? [point.latitude, point.longitude], saved?.zoom ?? 18);
      const tiles = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
        updateWhenIdle: true,
      }).addTo(map);
      tiles.on("tileerror", () => reportClientPerformance("MAP_FAILURE", "employee-current-map-tile", "An employee current-position map tile could not be loaded."));
      selectedLeafletRef.current = { map, overlay: leaflet.layerGroup().addTo(map), didFit: true };
      renderSelectedLeafletRef.current();
    });
    return () => {
      cancelled = true;
      const runtime = selectedLeafletRef.current;
      if (!runtime) return;
      const center = runtime.map.getCenter();
      selectedMapViewportRef.current = { employeeId: selectedEmployeeId, viewport: { center: [center.lat, center.lng], zoom: runtime.map.getZoom() } };
      runtime.map.remove();
      selectedLeafletRef.current = null;
    };
  }, [selectedEmployeeId]);

  useEffect(() => {
    renderSelectedLeafletRef.current = () => {
      if (googleMapsConfigured || !selected?.lastLocation) return;
      const runtime = selectedLeafletRef.current;
      if (!runtime) return;
      const point = selected.lastLocation;
      runtime.overlay.clearLayers();
      void import("leaflet").then((leaflet) => {
        if (selectedLeafletRef.current !== runtime) return;
        leaflet.circle([point.latitude, point.longitude], { radius: Math.max(4, point.accuracy), color: "#157a5b", fillColor: "#2fb985", fillOpacity: .16, weight: 2 }).addTo(runtime.overlay);
        leaflet.circleMarker([point.latitude, point.longitude], { radius: 8, weight: 3, color: "#ffffff", fillColor: "#157a5b", fillOpacity: 1 })
          .addTo(runtime.overlay)
          .bindPopup(`<strong>${escapeHtml(selected.name)}</strong><br>${escapeHtml(currentPlaceText(selected.currentPlace))}<br>Estimated radius ±${Math.round(point.accuracy)}m`);
      });
    };
    renderSelectedLeafletRef.current();
  }, [selected]);

  useEffect(() => {
    if (!googleMapsConfigured || !selectedMapNode.current || !selectedEmployeeId) return;
    let cancelled = false;
    const currentSelected = selectedRef.current;
    if (!currentSelected?.lastLocation) return;
    const point = currentSelected.lastLocation;
    const saved = selectedMapViewportRef.current?.employeeId === selectedEmployeeId ? selectedMapViewportRef.current.viewport : null;
    void renderGooglePointMap(selectedMapNode.current, [{
      latitude: point.latitude,
      longitude: point.longitude,
      title: currentSelected.name,
      detail: `${trackingStatusLabel(currentSelected.trackingHealth, Boolean(currentSelected.attendance))} · estimated radius ±${Math.round(point.accuracy)}m`,
      live: currentSelected.trackingHealth === "live",
      photoUrl: currentSelected.photoKey ? `/api/photos?key=${encodeURIComponent(currentSelected.photoKey)}` : null,
      placeLabel: currentPlaceText(currentSelected.currentPlace),
      status: currentSelected.trackingHealth,
      headingDegrees: point.headingDegrees,
      speedMetersPerSecond: point.speedMetersPerSecond,
    }], 18, saved).then((map) => {
      if (cancelled) map.remove();
      else selectedGoogleMapRef.current = map;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      const viewport = selectedGoogleMapRef.current?.getViewport();
      if (viewport) selectedMapViewportRef.current = { employeeId: selectedEmployeeId, viewport };
      selectedGoogleMapRef.current?.remove();
      selectedGoogleMapRef.current = null;
    };
  }, [selectedEmployeeId]);

  useEffect(() => {
    const point = selected?.lastLocation;
    if (!googleMapsConfigured || !point) return;
    selectedGoogleMapRef.current?.updatePoints?.([{
      latitude: point.latitude,
      longitude: point.longitude,
      title: selected.name,
      detail: `${trackingStatusLabel(selected.trackingHealth, Boolean(selected.attendance))} · estimated radius ±${Math.round(point.accuracy)}m`,
      live: selected.trackingHealth === "live",
      photoUrl: selected.photoKey ? `/api/photos?key=${encodeURIComponent(selected.photoKey)}` : null,
      placeLabel: currentPlaceText(selected.currentPlace),
      status: selected.trackingHealth,
      headingDegrees: point.headingDegrees,
      speedMetersPerSecond: point.speedMetersPerSecond,
    }]);
  }, [selected]);

  useEffect(() => {
    if (googleMapsConfigured || !historyMapScopeKey || !historyMapNode.current) return;
    let cancelled = false;
    void import("leaflet").then((leaflet) => {
      if (cancelled || !historyMapNode.current) return;
      const saved = historyMapViewportRef.current?.scopeKey === historyMapScopeKey
        ? historyMapViewportRef.current.viewport
        : null;
      const first = routePointsRef.current[0];
      const map = leaflet.map(historyMapNode.current, { fadeAnimation: false, inertia: false, markerZoomAnimation: false, scrollWheelZoom: false, zoomAnimation: false })
        .setView(saved?.center ?? (first ? [first.latitude, first.longitude] : [23.8103, 90.4125]), saved?.zoom ?? 15);
      const tiles = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
        updateWhenIdle: true,
      }).addTo(map);
      tiles.on("tileerror", () => reportClientPerformance("MAP_FAILURE", "employee-route-map-tile", "An employee movement map tile could not be loaded."));
      historyLeafletRef.current = { map, overlay: leaflet.layerGroup().addTo(map), didFit: Boolean(saved) };
      renderHistoryLeafletRef.current();
    });
    return () => {
      cancelled = true;
      const runtime = historyLeafletRef.current;
      if (!runtime) return;
      const center = runtime.map.getCenter();
      historyMapViewportRef.current = { scopeKey: historyMapScopeKey, viewport: { center: [center.lat, center.lng], zoom: runtime.map.getZoom() } };
      runtime.map.remove();
      historyLeafletRef.current = null;
    };
  }, [historyMapScopeKey]);

  useEffect(() => {
    renderHistoryLeafletRef.current = () => {
      if (googleMapsConfigured || routePoints.length === 0) return;
      const runtime = historyLeafletRef.current;
      if (!runtime) return;
      runtime.overlay.clearLayers();
      void import("leaflet").then((leaflet) => {
        if (historyLeafletRef.current !== runtime) return;
        const coordinates = routePoints.map((point) => [point.latitude, point.longitude] as [number, number]);
        leaflet.polyline(coordinates, { color: "#157a5b", opacity: .66, weight: 4, lineCap: "round", lineJoin: "round" }).addTo(runtime.overlay);
        const tailStart = routeTailStartIndex(coordinates.length);
        if (coordinates.length > 1) leaflet.polyline(coordinates.slice(tailStart), { color: "#0b5f45", opacity: .96, weight: 5, lineCap: "round", lineJoin: "round" }).addTo(runtime.overlay);
        routeMarkerIndexes(routePoints.length).forEach((index) => {
          const point = routePoints[index]!;
          const endpoint = index === 0 || index === routePoints.length - 1;
          const marker = endpoint
            ? leaflet.marker([point.latitude, point.longitude], { icon: leaflet.divIcon({ className: "route-endpoint-shell", html: `<span class="route-endpoint ${index === 0 ? "start" : "end"}">${index === 0 ? "S" : "E"}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }) })
            : leaflet.circleMarker([point.latitude, point.longitude], { radius: 4, weight: 2, color: "#157a5b", fillColor: "#ffffff", fillOpacity: 1 });
          marker.addTo(runtime.overlay).bindPopup(`${index === 0 ? "Route start" : index === routePoints.length - 1 ? "Route end" : "Recorded checkpoint"}<br>${new Date(point.capturedAt).toLocaleString()} · ±${Math.round(point.accuracy)}m`);
        });
        if (!runtime.didFit) {
          runtime.didFit = true;
          if (coordinates.length === 1) runtime.map.setView(coordinates[0]!, 16);
          else runtime.map.fitBounds(coordinates, { padding: [24, 24], maxZoom: 16, animate: false });
        }
      });
    };
    renderHistoryLeafletRef.current();
  }, [routePoints]);

  useEffect(() => {
    if (!googleMapsConfigured || !historyMapNode.current || !historyMapScopeKey || routePointsRef.current.length === 0) return;
    let cancelled = false;
    const saved = historyMapViewportRef.current?.scopeKey === historyMapScopeKey ? historyMapViewportRef.current.viewport : null;
    const initialPoints = routePointsRef.current;
    void renderGoogleRouteMap(historyMapNode.current, initialPoints.map((point, index) => ({
      latitude: point.latitude,
      longitude: point.longitude,
      title: index === 0 ? "Route start" : index === initialPoints.length - 1 ? "Route end" : "Recorded point",
      detail: `${new Date(point.capturedAt).toLocaleString()} · ±${Math.round(point.accuracy)}m`,
    })), saved).then((map) => {
      if (cancelled) map.remove();
      else historyGoogleMapRef.current = map;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      const viewport = historyGoogleMapRef.current?.getViewport();
      if (viewport) historyMapViewportRef.current = { scopeKey: historyMapScopeKey, viewport };
      historyGoogleMapRef.current?.remove();
      historyGoogleMapRef.current = null;
    };
  }, [historyMapScopeKey]);

  useEffect(() => {
    if (!googleMapsConfigured || routePoints.length === 0) return;
    historyGoogleMapRef.current?.updateRoute?.(routePoints.map((point, index) => ({
      latitude: point.latitude,
      longitude: point.longitude,
      title: index === 0 ? "Route start" : index === routePoints.length - 1 ? "Route end" : "Recorded point",
      detail: `${new Date(point.capturedAt).toLocaleString()} · ±${Math.round(point.accuracy)}m`,
    })));
  }, [routePoints]);

  return { selectedMapNode, historyMapNode, resetAllMapViewports, resetHistoryMapViewport, focusCurrentPosition, fitSelectedRoute };
}
