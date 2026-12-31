import { distanceMeters } from "@/lib/geo";

type Spot = { latitude: number; longitude: number; capturedAt: Date | string };

/**
 * Positions can arrive after a newer one: Android held them while the app
 * slept, and a wake signal sent one fresh position first. They still belong on
 * the route, thinned as if they had come in time: kept when the person moved,
 * or once per `anchorMs` during a stay, measured from the stored position just
 * before each of them.
 */
export function lateRoute(stored: Spot[], rules: { minMovement: number; anchorMs: number }) {
  const route = stored
    .map((spot) => ({ latitude: spot.latitude, longitude: spot.longitude, at: new Date(spot.capturedAt).getTime() }))
    .sort((left, right) => left.at - right.at);
  const placeOf = (at: number) => {
    let low = 0;
    let high = route.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (route[middle].at <= at) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return {
    needs(spot: Spot) {
      const at = new Date(spot.capturedAt).getTime();
      const before = route[placeOf(at) - 1];
      return !before || at - before.at >= rules.anchorMs || (at > before.at && distanceMeters(before, spot) >= rules.minMovement);
    },
    add(spot: Spot) {
      const at = new Date(spot.capturedAt).getTime();
      route.splice(placeOf(at), 0, { latitude: spot.latitude, longitude: spot.longitude, at });
    },
  };
}
