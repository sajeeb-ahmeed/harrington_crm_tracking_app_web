"use client";

import { routeMarkerIndexes } from "@/app/crm/utils/location-map-clusters";

type GoogleMapsApi = {
  Map: new (node: HTMLElement, options: Record<string, unknown>) => GoogleMapInstance;
  LatLngBounds: new () => GoogleBounds;
  InfoWindow: new (options?: Record<string, unknown>) => GoogleInfoWindow;
  Polyline: new (options: Record<string, unknown>) => GooglePolyline;
  Circle: new (options: Record<string, unknown>) => GooglePolyline;
  marker: { AdvancedMarkerElement: new (options: Record<string, unknown>) => GoogleMarker };
};

type GoogleLatLng = { lat: () => number; lng: () => number };
type GoogleMapInstance = {
  fitBounds: (bounds: GoogleBounds, padding?: number) => void;
  getCenter: () => GoogleLatLng | null;
  getZoom: () => number | undefined;
  setCenter: (center: { lat: number; lng: number }) => void;
  setZoom: (zoom: number) => void;
};
type GoogleBounds = { extend: (point: { lat: number; lng: number }) => void };
type GoogleInfoWindow = { open: (options: { map: GoogleMapInstance; anchor: GoogleMarker; content: string }) => void };
type GoogleMarker = { map: GoogleMapInstance | null };
type GooglePolyline = { setMap: (map: GoogleMapInstance | null) => void };

declare global {
  interface Window { google?: { maps: GoogleMapsApi }; __harringtonGoogleMapsPromise?: Promise<GoogleMapsApi>; }
}

const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() || "";
const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim() || "";

export const googleMapsConfigured = Boolean(apiKey && mapId);

async function loadGoogleMaps(): Promise<GoogleMapsApi> {
  if (window.google?.maps) return window.google.maps;
  if (!googleMapsConfigured) throw new Error("Google Maps is not configured.");
  if (!window.__harringtonGoogleMapsPromise) {
    window.__harringtonGoogleMapsPromise = new Promise((resolve, reject) => {
      const callback = `__harringtonMapsReady_${Date.now()}`;
      (window as unknown as Record<string, unknown>)[callback] = () => {
        delete (window as unknown as Record<string, unknown>)[callback];
        if (window.google?.maps) resolve(window.google.maps);
        else reject(new Error("Google Maps loaded without the Maps API."));
      };
      const script = document.createElement("script");
      script.async = true;
      script.defer = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&callback=${callback}&libraries=marker&v=weekly`;
      script.onerror = () => reject(new Error("Google Maps could not be loaded."));
      document.head.append(script);
    });
  }
  return window.__harringtonGoogleMapsPromise;
}

export type GoogleMapPoint = {
  latitude: number;
  longitude: number;
  title: string;
  detail?: string;
  live?: boolean;
  photoUrl?: string | null;
  placeLabel?: string | null;
  selected?: boolean;
  status?: string | null;
  headingDegrees?: number | null;
  speedMetersPerSecond?: number | null;
  onSelect?: () => void;
};

export type GoogleMapViewport = { center: [number, number]; zoom: number };
export type GoogleMapHandle = {
  remove: () => void;
  getViewport: () => GoogleMapViewport | null;
  fitPoints?: (points: Array<{ latitude: number; longitude: number }>, maximumZoom?: number) => void;
  focusPoint?: (point: { latitude: number; longitude: number }, zoom?: number) => void;
  updatePoints?: (points: GoogleMapPoint[]) => void;
  updateRoute?: (points: GoogleMapPoint[]) => void;
};

function currentViewport(map: GoogleMapInstance): GoogleMapViewport | null {
  const center = map.getCenter();
  const zoom = map.getZoom();
  if (!center || !Number.isFinite(zoom)) return null;
  return { center: [center.lat(), center.lng()], zoom: Number(zoom) };
}

export async function renderGooglePointMap(
  node: HTMLElement,
  points: GoogleMapPoint[],
  zoom = 12,
  viewport: GoogleMapViewport | null = null,
): Promise<GoogleMapHandle> {
  const maps = await loadGoogleMaps();
  const initialCenter = viewport?.center
    ? { lat: viewport.center[0], lng: viewport.center[1] }
    : points[0]
      ? { lat: points[0].latitude, lng: points[0].longitude }
      : { lat: 23.8103, lng: 90.4125 };
  const map = new maps.Map(node, { center: initialCenter, zoom: viewport?.zoom ?? zoom, mapId, mapTypeControl: false, streetViewControl: false, fullscreenControl: true });
  const info = new maps.InfoWindow();
  let markers: GoogleMarker[] = [];
  const replaceMarkers = (nextPoints: GoogleMapPoint[]) => {
    markers.forEach((marker) => { marker.map = null; });
    markers = nextPoints.map((point) => {
    const content = document.createElement("button");
    content.type = "button";
    content.className = `google-employee-marker status-${point.status || (point.live ? "live" : "attention")}${point.live ? " live" : " stale"}${point.selected ? " selected" : ""}`;
    const avatar = document.createElement("span");
    avatar.className = "google-employee-marker-avatar";
    avatar.textContent = initials(point.title);
    if (point.photoUrl) {
      const image = document.createElement("img");
      image.src = point.photoUrl;
      image.alt = "";
      image.addEventListener("error", () => image.remove(), { once: true });
      avatar.append(image);
    }
    if (point.headingDegrees != null && (point.speedMetersPerSecond ?? 0) >= .5) {
      const direction = document.createElement("i");
      direction.className = "employee-map-direction";
      direction.style.transform = `rotate(${point.headingDegrees}deg)`;
      direction.setAttribute("aria-hidden", "true");
      avatar.append(direction);
    }
    const copy = document.createElement("span");
    copy.className = "google-employee-marker-copy";
    const name = document.createElement("strong");
    name.textContent = point.title;
    const place = document.createElement("small");
    place.textContent = point.placeLabel || "Location recorded";
    copy.append(name, place);
    content.append(avatar, copy);
    content.setAttribute("aria-label", `${point.title}. ${point.placeLabel || "Location recorded"}. ${point.detail || "Recorded position"}`);
    const position = { lat: point.latitude, lng: point.longitude };
    const marker = new maps.marker.AdvancedMarkerElement({ map, position, title: point.title, content });
    content.addEventListener("click", () => {
      info.open({ map, anchor: marker, content: `<strong>${escapeHtml(point.title)}</strong><br>${escapeHtml(point.placeLabel || "Location recorded")}<br>${escapeHtml(point.detail || "Recorded position")}` });
      point.onSelect?.();
    });
    return marker;
  });
  };
  const fitPoints = (nextPoints: Array<{ latitude: number; longitude: number }>, maximumZoom = 13) => {
    if (nextPoints.length === 0) return;
    if (nextPoints.length === 1) {
      map.setCenter({ lat: nextPoints[0]!.latitude, lng: nextPoints[0]!.longitude });
      map.setZoom(Math.min(maximumZoom, 17));
      return;
    }
    const bounds = new maps.LatLngBounds();
    nextPoints.forEach((point) => bounds.extend({ lat: point.latitude, lng: point.longitude }));
    map.fitBounds(bounds, 48);
  };
  replaceMarkers(points);
  if (!viewport && points.length > 1) fitPoints(points);
  return {
    getViewport: () => currentViewport(map),
    fitPoints,
    focusPoint: (point, nextZoom = 17) => {
      map.setCenter({ lat: point.latitude, lng: point.longitude });
      map.setZoom(nextZoom);
    },
    updatePoints: replaceMarkers,
    remove: () => { markers.forEach((marker) => { marker.map = null; }); node.replaceChildren(); },
  };
}

export async function renderGoogleRouteMap(
  node: HTMLElement,
  points: GoogleMapPoint[],
  viewport: GoogleMapViewport | null = null,
): Promise<GoogleMapHandle> {
  const maps = await loadGoogleMaps();
  const initialCenter = viewport?.center
    ? { lat: viewport.center[0], lng: viewport.center[1] }
    : points[0]
      ? { lat: points[0].latitude, lng: points[0].longitude }
      : { lat: 23.8103, lng: 90.4125 };
  const map = new maps.Map(node, { center: initialCenter, zoom: viewport?.zoom ?? 15, mapId, mapTypeControl: false, streetViewControl: false });
  let polylines: GooglePolyline[] = [];
  let markers: GoogleMarker[] = [];
  const replaceRoute = (nextPoints: GoogleMapPoint[]) => {
    polylines.forEach((polyline) => polyline.setMap(null));
    markers.forEach((marker) => { marker.map = null; });
    const path = nextPoints.map((point) => ({ lat: point.latitude, lng: point.longitude }));
    const tailStart = Math.max(0, path.length - 40);
    polylines = path.length > 1 ? [
      new maps.Polyline({ map, path, strokeColor: "#157a5b", strokeOpacity: .66, strokeWeight: 4 }),
      new maps.Polyline({ map, path: path.slice(tailStart), strokeColor: "#0b5f45", strokeOpacity: .96, strokeWeight: 5 }),
    ] : [];
    const markerIndexes = routeMarkerIndexes(path.length);
    markers = markerIndexes.map((index) => new maps.marker.AdvancedMarkerElement({
      map,
      position: path[index],
      title: nextPoints[index]?.title || "Recorded point",
    }));
  };
  const fitPoints = (nextPoints: Array<{ latitude: number; longitude: number }>, maximumZoom = 16) => {
    if (nextPoints.length === 0) return;
    if (nextPoints.length === 1) {
      map.setCenter({ lat: nextPoints[0]!.latitude, lng: nextPoints[0]!.longitude });
      map.setZoom(maximumZoom);
      return;
    }
    const bounds = new maps.LatLngBounds();
    nextPoints.forEach((point) => bounds.extend({ lat: point.latitude, lng: point.longitude }));
    map.fitBounds(bounds, 48);
  };
  replaceRoute(points);
  if (!viewport && points.length > 1) fitPoints(points);
  return {
    getViewport: () => currentViewport(map),
    fitPoints,
    focusPoint: (point, nextZoom = 17) => {
      map.setCenter({ lat: point.latitude, lng: point.longitude });
      map.setZoom(nextZoom);
    },
    updateRoute: replaceRoute,
    remove: () => { polylines.forEach((polyline) => polyline.setMap(null)); markers.forEach((marker) => { marker.map = null; }); node.replaceChildren(); },
  };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] || character);
}

function initials(value: string) {
  return value.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "TM";
}
