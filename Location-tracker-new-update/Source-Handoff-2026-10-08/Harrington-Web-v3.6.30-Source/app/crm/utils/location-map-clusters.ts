export type ClusterPoint = { id: string; latitude: number; longitude: number };

export type MapPointCluster<T extends ClusterPoint> = {
  id: string;
  latitude: number;
  longitude: number;
  members: T[];
};

const earthRadiusKm = 6371;
export const TEAM_MAP_CLUSTER_RADIUS_KM = 5;

const distanceKm = (left: ClusterPoint, right: ClusterPoint) => {
  const latitudeDelta = (right.latitude - left.latitude) * Math.PI / 180;
  const longitudeDelta = (right.longitude - left.longitude) * Math.PI / 180;
  const leftLatitude = left.latitude * Math.PI / 180;
  const rightLatitude = right.latitude * Math.PI / 180;
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(leftLatitude) * Math.cos(rightLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
};

export function clusterMapPoints<T extends ClusterPoint>(points: T[], zoom: number, maximumDistanceKm = TEAM_MAP_CLUSTER_RADIUS_KM): MapPointCluster<T>[] {
  const clusters: Array<MapPointCluster<T>> = [];
  for (const point of [...points].sort((left, right) => left.id.localeCompare(right.id))) {
    const cluster = zoom < 15
      ? clusters.find((candidate) => candidate.members.every((member) => distanceKm(member, point) <= maximumDistanceKm))
      : undefined;
    if (!cluster) {
      clusters.push({ id: point.id, latitude: point.latitude, longitude: point.longitude, members: [point] });
      continue;
    }
    cluster.members.push(point);
    cluster.latitude = cluster.members.reduce((sum, member) => sum + member.latitude, 0) / cluster.members.length;
    cluster.longitude = cluster.members.reduce((sum, member) => sum + member.longitude, 0) / cluster.members.length;
    cluster.id = cluster.members.map((member) => member.id).sort().join(":");
  }
  return clusters;
}

export function clusterExpansionZoom(currentZoom: number, maximumZoom = 18) {
  return Math.min(maximumZoom, Math.max(15, Math.floor(currentZoom) + 3));
}

export function routeSegmentStyle(segmentIndex: number, segmentCount: number) {
  const progress = segmentCount <= 1 ? 1 : (segmentIndex + 1) / segmentCount;
  return {
    opacity: Number((0.24 + progress * 0.68).toFixed(2)),
    weight: Number((2.5 + progress * 2.2).toFixed(2)),
  };
}

/**
 * Keeps route evidence readable without creating one interactive map marker for
 * every five-second sample. Endpoints are always retained and intermediate
 * evidence is distributed evenly across the complete selected work session.
 */
export function routeMarkerIndexes(pointCount: number, maximumIntermediateMarkers = 24) {
  const safeCount = Math.max(0, Math.floor(pointCount));
  if (safeCount === 0) return [];
  if (safeCount === 1) return [0];
  const maximum = Math.max(0, Math.floor(maximumIntermediateMarkers));
  if (safeCount <= maximum + 2) return Array.from({ length: safeCount }, (_, index) => index);
  const indexes = new Set<number>([0, safeCount - 1]);
  for (let step = 1; step <= maximum; step += 1) {
    indexes.add(Math.round((step * (safeCount - 1)) / (maximum + 1)));
  }
  return [...indexes].sort((left, right) => left - right);
}

export function routeTailStartIndex(pointCount: number, maximumTailPoints = 40) {
  return Math.max(0, Math.floor(pointCount) - Math.max(2, Math.floor(maximumTailPoints)));
}
