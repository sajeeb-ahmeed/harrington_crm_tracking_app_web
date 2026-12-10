import { distanceMeters } from "@/lib/geo";

type CurrentPosition = {
  latitude: number;
  longitude: number;
  accuracy: number;
  placeLabel?: string | null;
};

type StoredPlace = {
  latitude: number;
  longitude: number;
  placeName?: string | null;
  formatted?: string | null;
  area?: string | null;
  city?: string | null;
  provider: string;
};

type WorkZone = { name: string };

export type CurrentPlaceView = {
  label: string;
  address: string | null;
  street: string | null;
  area: string | null;
  city: string | null;
  source: string;
  precise: boolean;
};

const cleanLabel = (value: unknown) => String(value || "").trim().replace(/\s+/g, " ").slice(0, 300);

function devicePlace(label: string): CurrentPlaceView {
  const parts = label.split(",").map((part) => part.trim()).filter(Boolean);
  return {
    label,
    address: label,
    street: parts[0] || null,
    area: parts.length > 2 ? parts.slice(1, -1).join(", ") : parts[1] || null,
    city: parts.length > 1 ? parts.at(-1)! : null,
    source: "device",
    precise: true,
  };
}

/**
 * Resolves the label shown beside a live coordinate. A profile/base address is
 * deliberately never used here: it describes the employee record, not the
 * handset's current position. A cached place is accepted only when it remains
 * spatially consistent with the latest GPS sample.
 */
export function currentPlaceForPosition(
  position: CurrentPosition | null | undefined,
  storedPlace: StoredPlace | null | undefined,
  zone: WorkZone | null | undefined,
): CurrentPlaceView | null {
  if (!position) return null;

  const reportedLabel = cleanLabel(position.placeLabel);
  if (reportedLabel) return devicePlace(reportedLabel);

  const maximumPlaceDistance = Math.max(120, Math.min(500, Math.max(0, position.accuracy) * 4));
  const storedDistance = storedPlace
    ? distanceMeters(position, storedPlace)
    : Number.POSITIVE_INFINITY;
  if (storedPlace && storedDistance <= maximumPlaceDistance) {
    const label = cleanLabel(storedPlace.formatted || storedPlace.placeName || storedPlace.area);
    if (label) {
      return {
        label,
        address: cleanLabel(storedPlace.formatted || storedPlace.placeName) || null,
        street: cleanLabel(storedPlace.placeName) || null,
        area: cleanLabel(storedPlace.area) || null,
        city: cleanLabel(storedPlace.city) || null,
        source: storedPlace.provider,
        precise: true,
      };
    }
  }

  if (zone?.name) {
    return {
      label: zone.name,
      address: zone.name,
      street: null,
      area: zone.name,
      city: null,
      source: "work-zone",
      precise: true,
    };
  }

  const coordinates = `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`;
  return {
    label: `Live GPS · ${coordinates}`,
    address: "Current coordinates received; street name is resolving.",
    street: null,
    area: null,
    city: null,
    source: "coordinates",
    precise: true,
  };
}
