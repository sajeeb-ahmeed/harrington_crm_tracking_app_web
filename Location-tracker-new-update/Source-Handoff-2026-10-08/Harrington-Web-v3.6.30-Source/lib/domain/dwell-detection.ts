import { distanceMeters } from "@/lib/geo";

export type DwellPoint = {
  id: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: Date | string;
  trackingSessionId?: string | null;
  isMocked?: boolean;
  suspicionFlags?: string[];
};

export type DwellSegment = {
  id: string;
  arrivalAt: string;
  departureAt: string;
  durationMinutes: number;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  sampleCount: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  trackingSessionId: string | null;
};

export function detectDwellSegments(
  input: DwellPoint[],
  options: { radiusMeters?: number; minimumMinutes?: number; maximumSignalGapMinutes?: number } = {},
): DwellSegment[] {
  const radiusMeters = options.radiusMeters ?? 50;
  const minimumMinutes = options.minimumMinutes ?? 8;
  const maximumSignalGapMs = (options.maximumSignalGapMinutes ?? 20) * 60_000;
  const points = input
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude) && point.accuracy <= 100 && !point.isMocked && !point.suspicionFlags?.includes("IMPLIED_SPEED_OVER_120_KMH"))
    .map((point) => ({ ...point, capturedAt: new Date(point.capturedAt) }))
    .filter((point) => Number.isFinite(point.capturedAt.getTime()))
    .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
  const result: DwellSegment[] = [];
  let cluster: typeof points = [];

  const finish = () => {
    if (cluster.length < 2) { cluster = []; return; }
    const first = cluster[0];
    const last = cluster.at(-1)!;
    const durationMinutes = Math.floor((last.capturedAt.getTime() - first.capturedAt.getTime()) / 60_000);
    if (durationMinutes < minimumMinutes) { cluster = []; return; }
    const latitude = cluster.reduce((sum, point) => sum + point.latitude, 0) / cluster.length;
    const longitude = cluster.reduce((sum, point) => sum + point.longitude, 0) / cluster.length;
    const averageAccuracy = cluster.reduce((sum, point) => sum + point.accuracy, 0) / cluster.length;
    const observedRadius = Math.max(...cluster.map((point) => distanceMeters({ latitude, longitude }, point)));
    result.push({
      id: `${first.id}:${last.id}`,
      arrivalAt: first.capturedAt.toISOString(),
      departureAt: last.capturedAt.toISOString(),
      durationMinutes,
      latitude,
      longitude,
      radiusMeters: Math.round(Math.max(observedRadius, averageAccuracy)),
      sampleCount: cluster.length,
      confidence: averageAccuracy <= 20 && cluster.length >= 3 ? "HIGH" : averageAccuracy <= 50 ? "MEDIUM" : "LOW",
      trackingSessionId: first.trackingSessionId ?? null,
    });
    cluster = [];
  };

  for (const point of points) {
    const previous = cluster.at(-1);
    if (!previous) { cluster = [point]; continue; }
    const sessionChanged = (previous.trackingSessionId ?? null) !== (point.trackingSessionId ?? null);
    const signalGap = point.capturedAt.getTime() - previous.capturedAt.getTime();
    const center = {
      latitude: cluster.reduce((sum, item) => sum + item.latitude, 0) / cluster.length,
      longitude: cluster.reduce((sum, item) => sum + item.longitude, 0) / cluster.length,
    };
    const outside = distanceMeters(center, point) > radiusMeters + Math.min(point.accuracy, 30);
    if (sessionChanged || signalGap > maximumSignalGapMs || outside) {
      finish();
      cluster = [point];
    } else cluster.push(point);
  }
  finish();
  return result;
}
