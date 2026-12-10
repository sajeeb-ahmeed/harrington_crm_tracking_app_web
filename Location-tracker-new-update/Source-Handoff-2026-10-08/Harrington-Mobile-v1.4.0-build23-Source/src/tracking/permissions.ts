import * as Location from "expo-location";
import { correctDeviceTimestamp } from "../api/clock";

export type PermissionResult = {
  foreground: boolean;
  background: boolean;
  servicesEnabled: boolean;
};

// Any granted location access counts. Requiring "Precise" rejected every phone
// where the employee tapped "Approximate" in the Android 12+ dialog, and
// requiring "Allow all the time" rejected phones whose OEM hides that option.
// The app records through a location foreground service, which Android allows
// with ordinary "While using the app" access.
function hasLocationAccess(permission: Awaited<ReturnType<typeof Location.getForegroundPermissionsAsync>>) {
  return permission.status === "granted";
}

export async function requestTrackingPermissions(options: { background?: boolean } = {}): Promise<PermissionResult> {
  // Some OEM builds throw (instead of resolving "denied") when the permission
  // activity cannot be shown, e.g. while the app is transitioning. Never let
  // that surface as an unexplained sign-in or check-in failure.
  try {
    let foreground = await Location.getForegroundPermissionsAsync();
    if (!hasLocationAccess(foreground) && foreground.canAskAgain !== false) {
      foreground = await Location.requestForegroundPermissionsAsync();
    }
    const provider = await Location.getProviderStatusAsync().catch(() => null);
    if (!hasLocationAccess(foreground)) {
      return { foreground: false, background: false, servicesEnabled: provider?.locationServicesEnabled ?? true };
    }
    let background = await Location.getBackgroundPermissionsAsync().catch(() => null);
    // Optional extra: Android 11+ opens a Settings page for this, so it is only
    // asked for when explicitly requested and never required.
    if (options.background && background?.status !== "granted") {
      background = await Location.requestBackgroundPermissionsAsync().catch(() => background);
    }
    return {
      foreground: true,
      background: background?.status === "granted",
      servicesEnabled: provider?.locationServicesEnabled ?? true,
    };
  } catch {
    return getTrackingPermissions().catch(() => ({ foreground: false, background: false, servicesEnabled: true }));
  }
}

export async function getTrackingPermissions(): Promise<PermissionResult> {
  const [foreground, background, provider] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync().catch(() => null),
    Location.getProviderStatusAsync().catch(() => null),
  ]);
  return {
    foreground: hasLocationAccess(foreground),
    background: background?.status === "granted",
    servicesEnabled: provider?.locationServicesEnabled ?? true,
  };
}

/** Shows Android's one-tap "Turn on location" dialog. Never throws. */
export async function ensureLocationServicesOn(): Promise<boolean> {
  try {
    const provider = await Location.getProviderStatusAsync();
    if (provider.locationServicesEnabled) return true;
    await Location.enableNetworkProviderAsync();
    const after = await Location.getProviderStatusAsync();
    return after.locationServicesEnabled;
  } catch {
    return false;
  }
}

export async function reverseGeocodePlaceLabel(
  latitude: number,
  longitude: number,
): Promise<string | null> {
  try {
    // Android's Geocoder is a network service with no timeout. A slow or
    // unreachable geocoder used to hang the background location task, and
    // because Android delivers location tasks one at a time, every later point
    // was blocked too: tracking silently stopped. Never wait more than 4 s.
    const results = await Promise.race([
      Location.reverseGeocodeAsync({ latitude, longitude }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
    ]);
    const [address] = results ?? [];
    if (!address) return null;
    const street = [address.streetNumber, address.street].filter(Boolean).join(" ").trim();
    const parts = address.formattedAddress
      ? [address.formattedAddress]
      : [
          address.name && address.name !== address.street ? address.name : null,
          street || address.street,
          address.district,
          address.subregion,
          address.city,
          address.region,
          address.postalCode,
          address.country,
        ];
    const normalized = parts
      .filter((part): part is string => Boolean(part?.trim()))
      .map((part) => part.trim())
      // Some OEM geocoders occasionally prefix a formatted address with a
      // damaged one-character locality (for example "h, 3 Road..."). Do not
      // show that low-quality fragment as the employee's work area.
      .map((part) => part.replace(/^\s*[A-Za-z]\s*,\s*(?=\d|road\b|house\b)/i, ""));
    return [...new Set(normalized)].join(", ").slice(0, 300) || null;
  } catch {
    // A GPS point remains valid if Android's optional geocoder is unavailable.
    return null;
  }
}

function withTimeout<T>(operation: Promise<T>, milliseconds: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation.catch(() => null),
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), milliseconds); }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * Obtains a check-in/check-out position on every class of Android device.
 *
 * The previous single BestForNavigation request with a 10-second limit and a
 * 60-second/150 m cached fallback failed on budget phones, indoors and on
 * devices without a recent GNSS fix. That is why check-in worked on some
 * phones and not on others. The sequence below degrades gracefully:
 *   1. a recent, reasonably accurate cached fix (instant),
 *   2. a fresh high-accuracy fix,
 *   3. a fresh balanced (Wi-Fi / cell) fix,
 *   4. any cached fix from the last 15 minutes.
 * The server records approximate accuracy with an automatic reason instead of
 * rejecting it.
 */
export async function getCheckPoint() {
  const permission = await Location.getForegroundPermissionsAsync();
  if (permission.status !== "granted") {
    throw new Error("Location permission is not enabled. Allow Precise location for Harrington Field.");
  }
  const services = await Location.getProviderStatusAsync().catch(() => null);
  if (services && !services.locationServicesEnabled) {
    throw new Error("Phone Location (GPS) is turned off. Turn on Location in quick settings, then try again.");
  }

  let location = await Location.getLastKnownPositionAsync({ maxAge: 30_000, requiredAccuracy: 100 }).catch(() => null);
  if (!location) {
    location = await withTimeout(Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
      mayShowUserSettingsDialog: true,
    }), 15_000);
  }
  if (!location) {
    location = await withTimeout(Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }), 10_000);
  }
  if (!location) {
    location = await Location.getLastKnownPositionAsync({ maxAge: 15 * 60_000 }).catch(() => null);
  }
  if (!location) {
    throw new Error("Your phone could not find a GPS position yet. Step near a window or outside for a moment, then tap again.");
  }

  const placeLabel = await withTimeout(
    reverseGeocodePlaceLabel(location.coords.latitude, location.coords.longitude),
    2_500,
  );
  const accuracy = Math.max(0, location.coords.accuracy ?? 0);
  // Location timestamps come from the GNSS chip or the system clock depending
  // on provider; a cached fix may be minutes old. The server re-anchors live
  // attendance events, so send the device time of this request when the fix
  // timestamp is implausible.
  const fixTime = Number.isFinite(location.timestamp) && Math.abs(Date.now() - location.timestamp) < 15 * 60_000
    ? location.timestamp
    : Date.now();
  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracy,
    capturedAt: new Date(correctDeviceTimestamp(fixTime)).toISOString(),
    placeLabel,
    positionSource: accuracy <= 100 ? "gps" as const : "network" as const,
    foreground: true,
    speedMetersPerSecond: location.coords.speed != null && location.coords.speed >= 0 ? Math.min(location.coords.speed, 200) : null,
    headingDegrees: location.coords.heading != null && location.coords.heading >= 0 && location.coords.heading <= 360 ? location.coords.heading : null,
  };
}
