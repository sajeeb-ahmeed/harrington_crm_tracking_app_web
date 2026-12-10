"use client";

import { useCallback, useEffect, useRef } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { googleMapsConfigured, renderGooglePointMap, type GoogleMapHandle, type GoogleMapViewport } from "@/lib/google-maps-client";
import { clusterExpansionZoom, clusterMapPoints, TEAM_MAP_CLUSTER_RADIUS_KM } from "../utils/location-map-clusters";
import { currentPlaceText, markerInitials, shortEmployeeName, trackingStatusLabel, type LocationEmployee } from "../enterprise/location-workspace-model";
import { reportClientPerformance } from "../performance-client";

type LeafletModule = typeof import("leaflet");
type LeafletRuntime = {
  leaflet: LeafletModule;
  map: LeafletMap;
  markerLayer: LayerGroup;
  didFitInitialBounds: boolean;
  zoomHandler: () => void;
};

export function useLocationTeamMap(
  employees: LocationEmployee[],
  selectedEmployeeId: string | null,
  openHistoryRef: { current: (employee: LocationEmployee) => void },
) {
  const mapNode = useRef<HTMLDivElement | null>(null);
  const googleMapRef = useRef<GoogleMapHandle | null>(null);
  const mapViewportRef = useRef<GoogleMapViewport | null>(null);
  const leafletRuntimeRef = useRef<LeafletRuntime | null>(null);
  const expandedClusterIdsRef = useRef<Set<string> | null>(null);
  const expandedClusterZoomRef = useRef<number | null>(null);
  const employeesRef = useRef(employees);
  const selectedEmployeeIdRef = useRef(selectedEmployeeId);
  const renderLeafletMarkersRef = useRef<() => void>(() => undefined);
  const googlePoints = useCallback(() => employeesRef.current
    .filter((employee) => employee.attendance && employee.lastLocation)
    .map((employee) => ({
      latitude: employee.lastLocation!.latitude,
      longitude: employee.lastLocation!.longitude,
      title: employee.name,
      detail: `${employee.trackingHealth === "live" ? "Live position" : "Last known position"} · ${new Date(employee.lastLocation!.capturedAt).toLocaleString()} · ±${Math.round(employee.lastLocation!.accuracy)}m`,
      live: employee.trackingHealth === "live",
      photoUrl: employee.photoKey ? `/api/photos?key=${encodeURIComponent(employee.photoKey)}` : null,
      placeLabel: currentPlaceText(employee.currentPlace),
      selected: selectedEmployeeIdRef.current === employee.id,
      status: employee.trackingHealth,
      headingDegrees: employee.lastLocation!.headingDegrees,
      speedMetersPerSecond: employee.lastLocation!.speedMetersPerSecond,
      onSelect: () => openHistoryRef.current(employee),
    })), [openHistoryRef]);
  const reframeTeam = useCallback(() => {
    const valid = employeesRef.current.filter((employee) => employee.attendance && employee.lastLocation);
    if (!valid.length) return;
    const points = valid.map((employee) => ({ latitude: employee.lastLocation!.latitude, longitude: employee.lastLocation!.longitude }));
    const map = leafletRuntimeRef.current?.map;
    if (map) {
      if (points.length === 1) map.setView([points[0]!.latitude, points[0]!.longitude], 16, { animate: false });
      else map.fitBounds(points.map((point) => [point.latitude, point.longitude] as [number, number]), { padding: [56, 56], maxZoom: 13, animate: false });
    }
    googleMapRef.current?.fitPoints?.(points, 13);
  }, []);

  useEffect(() => {
    employeesRef.current = employees;
    selectedEmployeeIdRef.current = selectedEmployeeId;
    renderLeafletMarkersRef.current = () => {
    const runtime = leafletRuntimeRef.current;
    if (!runtime) return;
    const { leaflet, map, markerLayer } = runtime;
    const selectedId = selectedEmployeeIdRef.current;
    const valid = employeesRef.current.filter((employee) => employee.attendance && employee.lastLocation);
    markerLayer.clearLayers();

    const groupedClusters = clusterMapPoints(valid.map((employee) => ({
      ...employee,
      latitude: employee.lastLocation!.latitude,
      longitude: employee.lastLocation!.longitude,
    })), map.getZoom());
    const clusters = groupedClusters.flatMap((cluster) => (
      cluster.members.length > 1 && cluster.members.every((member) => expandedClusterIdsRef.current?.has(member.id))
        ? cluster.members.map((member) => ({ id: member.id, latitude: member.latitude, longitude: member.longitude, members: [member] }))
        : [cluster]
    ));

    clusters.forEach((cluster, clusterIndex) => {
      if (cluster.members.length > 1) {
        const node = document.createElement("button");
        node.type = "button";
        node.className = `employee-map-cluster${cluster.members.some((member) => member.id === selectedId) ? " selected" : ""}`;
        node.setAttribute("aria-label", `${cluster.members.length} employees grouped within ${TEAM_MAP_CLUSTER_RADIUS_KM} kilometers: ${cluster.members.map((member) => member.name).join(", ")}. Select to show individual employees.`);
        const avatars = document.createElement("span");
        avatars.className = "employee-map-cluster-avatars";
        cluster.members.slice(0, 3).forEach((member) => {
          const avatar = document.createElement("span");
          avatar.className = "employee-map-cluster-avatar";
          avatar.textContent = markerInitials(member.name);
          if (member.photoKey) {
            const photo = document.createElement("img");
            photo.src = `/api/photos?key=${encodeURIComponent(member.photoKey)}`;
            photo.alt = "";
            photo.addEventListener("error", () => photo.remove(), { once: true });
            avatar.append(photo);
          }
          avatars.append(avatar);
        });
        const summary = document.createElement("span");
        summary.className = "employee-map-cluster-summary";
        const count = document.createElement("strong");
        count.textContent = `${cluster.members.length} employees`;
        const descriptor = document.createElement("small");
        descriptor.textContent = `Within ${TEAM_MAP_CLUSTER_RADIUS_KM} km`;
        summary.append(count, descriptor);
        node.append(avatars, summary);
        const expandCluster = () => {
          expandedClusterIdsRef.current = new Set(cluster.members.map((member) => member.id));
          const clusterBounds = leaflet.latLngBounds(cluster.members.map((member) => [member.latitude, member.longitude] as [number, number]));
          map.fitBounds(clusterBounds, { padding: [72, 72], maxZoom: clusterExpansionZoom(map.getZoom()), animate: false });
          expandedClusterZoomRef.current = map.getZoom();
          renderLeafletMarkersRef.current();
        };
        node.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          expandCluster();
        });
        const icon = leaflet.divIcon({ html: node, className: "employee-map-cluster-shell", iconSize: [172, 50], iconAnchor: [86, 25] });
        leaflet.marker([cluster.latitude, cluster.longitude], { icon, keyboard: false, title: `${cluster.members.length} employees within ${TEAM_MAP_CLUSTER_RADIUS_KM} km` }).addTo(markerLayer).on("click", expandCluster);
        return;
      }

      const employee = cluster.members[0];
      if (!employee) return;
      const point = employee.lastLocation!;
      const isLive = employee.trackingHealth === "live";
      const status = trackingStatusLabel(employee.trackingHealth, Boolean(employee.attendance));
      const placeLabel = currentPlaceText(employee.currentPlace);
      const markerNode = document.createElement("div");
      const labelToLeft = clusterIndex % 2 === 1;
      markerNode.className = `employee-map-marker location-workspace-marker status-${employee.trackingHealth || "attention"}${labelToLeft ? " label-left" : ""}${isLive ? "" : " stale"}${selectedId === employee.id ? " selected" : ""}`;
      markerNode.setAttribute("aria-label", `${employee.name}, ${placeLabel}, ${isLive ? "live position" : `last known position, ${status}`}`);
      const markerAvatar = document.createElement("span");
      markerAvatar.className = "employee-map-avatar";
      const markerFallback = document.createElement("span");
      markerFallback.className = "employee-map-initials";
      markerFallback.textContent = markerInitials(employee.name);
      markerAvatar.append(markerFallback);
      if (employee.photoKey) {
        const photo = document.createElement("img");
        photo.src = `/api/photos?key=${encodeURIComponent(employee.photoKey)}`;
        photo.alt = "";
        photo.addEventListener("error", () => photo.remove(), { once: true });
        markerAvatar.append(photo);
      }
      if (point.headingDegrees != null && (point.speedMetersPerSecond ?? 0) >= .5) {
        const direction = document.createElement("i");
        direction.className = "employee-map-direction";
        direction.style.transform = `rotate(${point.headingDegrees}deg)`;
        direction.setAttribute("aria-hidden", "true");
        markerAvatar.append(direction);
      }
      const markerCopy = document.createElement("span");
      markerCopy.className = "employee-map-copy";
      const markerName = document.createElement("span");
      markerName.className = "employee-map-name";
      markerName.textContent = shortEmployeeName(employee.name);
      const markerPlace = document.createElement("span");
      markerPlace.className = "employee-map-place";
      markerPlace.textContent = placeLabel;
      markerCopy.append(markerName, markerPlace);
      markerNode.append(markerAvatar, markerCopy);
      const markerIcon = leaflet.divIcon({ html: markerNode, className: "employee-map-marker-shell", iconSize: [160, 48], iconAnchor: [labelToLeft ? 140 : 20, 24], popupAnchor: [0, -28] });
      const popup = document.createElement("div");
      popup.className = "employee-location-popup";
      const popupAvatar = markerAvatar.cloneNode(true);
      const popupCopy = document.createElement("span");
      const popupName = document.createElement("strong");
      const popupPlace = document.createElement("span");
      const popupMeta = document.createElement("small");
      popupName.textContent = employee.name;
      popupPlace.textContent = placeLabel;
      popupMeta.textContent = `${status} · ${new Date(point.capturedAt).toLocaleString()} · ±${Math.round(point.accuracy)}m`;
      popupCopy.append(popupName, popupPlace, popupMeta);
      popup.append(popupAvatar, popupCopy);
      leaflet.marker([point.latitude, point.longitude], { icon: markerIcon, keyboard: true, riseOnHover: true, title: `${employee.name} · ${placeLabel}`, alt: `${employee.name} location at ${placeLabel}` })
        .addTo(markerLayer)
        .bindPopup(popup)
        .on("click", () => openHistoryRef.current(employee));
    });

    if (!runtime.didFitInitialBounds && !mapViewportRef.current && valid.length > 1) {
      runtime.didFitInitialBounds = true;
      const bounds = valid.map((employee) => [employee.lastLocation!.latitude, employee.lastLocation!.longitude] as [number, number]);
      map.fitBounds(bounds, { padding: [56, 56], maxZoom: 13, animate: false });
    }
    };
    if (!googleMapsConfigured) renderLeafletMarkersRef.current();
  }, [employees, openHistoryRef, selectedEmployeeId]);

  useEffect(() => {
    if (googleMapsConfigured || !mapNode.current) return;
    let cancelled = false;
    void import("leaflet").then((leaflet) => {
      if (cancelled || !mapNode.current) return;
      const savedViewport = mapViewportRef.current;
      const first = employeesRef.current.find((employee) => employee.attendance && employee.lastLocation)?.lastLocation;
      const center: [number, number] = first ? [first.latitude, first.longitude] : [23.8103, 90.4125];
      const map = leaflet.map(mapNode.current, { fadeAnimation: false, inertia: false, markerZoomAnimation: false, scrollWheelZoom: false, zoomAnimation: false })
        .setView(savedViewport?.center ?? center, savedViewport?.zoom ?? 11);
      const tiles = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
        updateWhenIdle: true,
      }).addTo(map);
      tiles.on("tileerror", () => reportClientPerformance("MAP_FAILURE", "team-map-tile", "A team map tile could not be loaded."));
      const markerLayer = leaflet.layerGroup().addTo(map);
      const zoomHandler = () => {
        if (expandedClusterZoomRef.current != null && map.getZoom() < expandedClusterZoomRef.current) {
          expandedClusterIdsRef.current = null;
          expandedClusterZoomRef.current = null;
        }
        renderLeafletMarkersRef.current();
      };
      leafletRuntimeRef.current = { leaflet, map, markerLayer, didFitInitialBounds: Boolean(savedViewport), zoomHandler };
      map.on("zoomend", zoomHandler);
      renderLeafletMarkersRef.current();
    });
    return () => {
      cancelled = true;
      const runtime = leafletRuntimeRef.current;
      if (!runtime) return;
      const center = runtime.map.getCenter();
      mapViewportRef.current = { center: [center.lat, center.lng], zoom: runtime.map.getZoom() };
      runtime.map.off("zoomend", runtime.zoomHandler);
      runtime.map.remove();
      leafletRuntimeRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!googleMapsConfigured || !mapNode.current) return;
    let cancelled = false;
    const savedViewport = mapViewportRef.current;
    void renderGooglePointMap(mapNode.current, googlePoints(), 11, savedViewport).then((map) => {
      if (cancelled) map.remove();
      else googleMapRef.current = map;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      const viewport = googleMapRef.current?.getViewport();
      if (viewport) mapViewportRef.current = viewport;
      googleMapRef.current?.remove();
      googleMapRef.current = null;
    };
  }, [googlePoints]);

  useEffect(() => {
    if (!googleMapsConfigured) return;
    googleMapRef.current?.updatePoints?.(googlePoints());
  }, [employees, googlePoints, selectedEmployeeId]);

  return { mapNode, reframeTeam };
}
