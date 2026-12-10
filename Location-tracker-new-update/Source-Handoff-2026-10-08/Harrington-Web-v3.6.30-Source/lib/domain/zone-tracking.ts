import { audit } from "@/lib/audit";
import { zoneForPoint, type Geofence } from "@/lib/geo";
import { notifyUsers } from "@/lib/notify";
import { emitRealtime } from "@/lib/realtime";

type MutableTracking = {
  id: string;
  employeeId: string;
  lastZoneId?: string | null;
  lastZoneName?: string | null;
};

// Detects when an employee crosses into or out of a configured work zone and
// records the transition once (audit trail + realtime event + a low-priority
// notification to their manager). Mutates `tracking.lastZoneId/Name` in place;
// the caller is responsible for persisting the tracking session afterwards.
// Returns whether the zone changed so callers can avoid extra work.
export async function recordZoneTransition(input: {
  tracking: MutableTracking;
  employeeName: string;
  managerUserId?: string | null;
  point: { latitude: number; longitude: number };
  capturedAt: Date;
  geofences: Geofence[];
}): Promise<{ changed: boolean; zone: Geofence | null }> {
  const zone = zoneForPoint(input.point, input.geofences);
  const previousId = input.tracking.lastZoneId ?? null;
  const previousName = input.tracking.lastZoneName ?? null;
  const nextId = zone?.id ?? null;
  if (previousId === nextId) return { changed: false, zone };

  input.tracking.lastZoneId = nextId;
  input.tracking.lastZoneName = zone?.name ?? null;

  const employeeId = input.tracking.employeeId;

  // A move from one zone straight into another is both an exit and an entry.
  if (previousId) {
    await audit({
      actorUserId: employeeId,
      action: "LOCATION_ZONE_EXIT",
      entityType: "LOCATION",
      entityId: employeeId,
      detail: `${input.employeeName} left zone "${previousName ?? previousId}".`,
      dedupeWindowMs: 30_000,
    });
  }
  if (zone) {
    await audit({
      actorUserId: employeeId,
      action: "LOCATION_ZONE_ENTER",
      entityType: "LOCATION",
      entityId: employeeId,
      detail: `${input.employeeName} entered zone "${zone.name}".`,
      dedupeWindowMs: 30_000,
    });
  }

  emitRealtime("location:zone", {
    employeeId,
    zone: zone ? { id: zone.id, name: zone.name } : null,
    previousZone: previousId ? { id: previousId, name: previousName } : null,
    at: input.capturedAt.toISOString(),
  }, [`location:${employeeId}`]);

  if (input.managerUserId) {
    await notifyUsers([input.managerUserId], {
      type: "LOCATION_ZONE",
      title: zone ? "Employee entered a zone" : "Employee left a zone",
      message: zone
        ? `${input.employeeName} entered ${zone.name}.`
        : `${input.employeeName} left ${previousName ?? "a work zone"}.`,
      priority: "LOW",
      actionUrl: "/?view=location",
      entityType: "LOCATION",
      entityId: employeeId,
    });
  }

  return { changed: true, zone };
}
