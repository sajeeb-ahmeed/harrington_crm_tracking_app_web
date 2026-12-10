import * as Location from "expo-location";
import { AppState } from "react-native";
import { useAppStore } from "../state/store";
import type { CapturedPosition } from "../types/contracts";

const toCapturedPosition = (location: Location.LocationObject): CapturedPosition => {
  const accuracy = Math.max(0, location.coords.accuracy ?? 0);
  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracy,
    capturedAt: new Date(location.timestamp).toISOString(),
    positionSource: accuracy <= 100 ? "gps" : "network",
    foreground: AppState.currentState === "active",
    speedMetersPerSecond: location.coords.speed != null && location.coords.speed >= 0 ? location.coords.speed : null,
    headingDegrees: location.coords.heading != null && location.coords.heading >= 0 ? location.coords.heading : null,
  };
};

/**
 * Captures message-time work context only inside an active attendance session.
 * The server redacts coordinates for chat viewers without the dedicated
 * permission; this client-side boundary prevents off-shift capture.
 */
export async function getMessageLocationSnapshot(): Promise<CapturedPosition | null> {
  if (!useAppStore.getState().attendanceCheckedIn) return null;

  const [permission, servicesEnabled] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.hasServicesEnabledAsync(),
  ]);
  if (!permission.granted) {
    throw new Error("Required work-session access is not enabled.");
  }
  if (!servicesEnabled) {
    throw new Error("A required device service is turned off. Enable it before sending a field update.");
  }

  const lastKnown = await Location.getLastKnownPositionAsync({
    maxAge: 2 * 60_000,
    requiredAccuracy: 250,
  });
  if (lastKnown) return toCapturedPosition(lastKnown);

  const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.BestForNavigation });
  return toCapturedPosition(current);
}
