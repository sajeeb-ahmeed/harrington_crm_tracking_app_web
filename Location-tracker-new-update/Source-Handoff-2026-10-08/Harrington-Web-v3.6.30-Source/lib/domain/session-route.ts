type SessionRoutePoint = {
  id: string;
  attendanceSessionId?: string | null;
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: Date | string;
  verification?: string | null;
  suspicionFlags?: string[];
};

type WorkSessionCandidate = {
  id: string;
  status: string;
  checkInTime: Date | string;
};

const validCoordinate = (point: SessionRoutePoint) => (
  Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
  Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180 &&
  Number.isFinite(point.accuracy) && point.accuracy > 0 && point.accuracy <= 100
);

/**
 * Produces a defensive, display-safe route for exactly one attendance session.
 * The selected session id is checked again even when the database query was
 * already scoped, preventing accidental cross-session map composition.
 */
export function sessionRoutePoints<T extends SessionRoutePoint>(
  points: T[],
  attendanceSessionId: string,
  maximumPoints = 1_200,
): T[] {
  const unique = new Map<string, T>();
  for (const point of points) {
    if (point.attendanceSessionId !== attendanceSessionId) continue;
    if (point.verification === "UNVERIFIED") continue;
    if (!validCoordinate(point)) continue;
    if (point.suspicionFlags?.includes("IMPLIED_SPEED_OVER_120_KMH")) continue;
    if (!unique.has(point.id)) unique.set(point.id, point);
  }
  const ordered = [...unique.values()].sort((left, right) => (
    new Date(left.capturedAt).getTime() - new Date(right.capturedAt).getTime()
  ));
  const limit = Math.max(2, Math.floor(maximumPoints));
  if (ordered.length <= limit) return ordered;

  const sampled: T[] = [];
  const lastIndex = ordered.length - 1;
  for (let index = 0; index < limit; index += 1) {
    const sourceIndex = Math.round(index * lastIndex / (limit - 1));
    const point = ordered[sourceIndex];
    if (sampled.at(-1)?.id !== point.id) sampled.push(point);
  }
  if (sampled.at(-1)?.id !== ordered.at(-1)?.id) sampled.push(ordered.at(-1)!);
  return sampled;
}

/** Active check-in is always the default; otherwise the newest session wins. */
export function defaultWorkSession<T extends WorkSessionCandidate>(sessions: T[]): T | null {
  if (!sessions.length) return null;
  return sessions.find((session) => session.status === "OPEN")
    ?? [...sessions].sort((left, right) => (
      new Date(right.checkInTime).getTime() - new Date(left.checkInTime).getTime()
    ))[0]
    ?? null;
}
