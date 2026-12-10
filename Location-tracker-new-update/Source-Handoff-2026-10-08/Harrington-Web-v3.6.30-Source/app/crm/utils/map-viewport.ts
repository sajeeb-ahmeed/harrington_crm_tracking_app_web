import type { GoogleMapHandle } from "@/lib/google-maps-client";

type LeafletViewportMap = {
  _animatingZoom?: boolean;
  dragging?: { disable: () => void };
  getCenter: () => { lat: number; lng: number };
  getZoom: () => number;
  getContainer?: () => HTMLElement;
  invalidateSize: (options?: { animate?: boolean }) => unknown;
  remove: () => void;
  scrollWheelZoom?: { _timer?: ReturnType<typeof window.setTimeout>; disable: () => void };
  stop?: () => unknown;
};

export const leafletMapHandle = (map: LeafletViewportMap, invalidateAfterMs = 50): GoogleMapHandle => {
  let removed = false;
  const invalidateTimer = window.setTimeout(() => {
    if (removed) return;
    try {
      const container = map.getContainer?.();
      if (container && !container.isConnected) return;
      map.invalidateSize({ animate: false });
    } catch {
      // React navigation can detach the map pane immediately before effect cleanup.
      // A resize is only a layout correction, so it is safe to ignore at that point.
    }
  }, invalidateAfterMs);

  return {
    getViewport: () => {
      if (removed) return null;
      try {
        const center = map.getCenter();
        const zoom = map.getZoom();
        return Number.isFinite(center.lat) && Number.isFinite(center.lng) && Number.isFinite(zoom)
          ? { center: [center.lat, center.lng], zoom }
          : null;
      } catch {
        return null;
      }
    },
    remove: () => {
      if (removed) return;
      removed = true;
      window.clearTimeout(invalidateTimer);
      try {
        const wheelTimer = map.scrollWheelZoom?._timer;
        if (wheelTimer !== undefined) window.clearTimeout(wheelTimer);
        map.scrollWheelZoom?.disable();
        map.dragging?.disable();
        map._animatingZoom = false;
        map.stop?.();
        map.remove();
      } catch {
        // Leaflet cleanup is idempotent from the application's perspective.
      }
    },
  };
};
