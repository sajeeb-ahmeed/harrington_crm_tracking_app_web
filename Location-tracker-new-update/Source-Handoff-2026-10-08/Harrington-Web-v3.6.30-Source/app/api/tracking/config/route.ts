import { SystemSetting } from "@/db/models";
import { getActor, hasPermission, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { trackingConfig } from "@/lib/geo";
import { PERMISSIONS } from "@/lib/permissions";
import { jsonError } from "@/lib/request";
import { TrackingConfigBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";

export const runtime = "nodejs";

// Read the team's tracking policy. The native/background client calls this on start
// (and periodically) to know whether/when to track; any employee who can be tracked
// may read it.
export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    // The native client (checks in), admins managing the policy, and location
    // viewers may all read it.
    const canRead = hasPermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN)
      || hasPermission(actor, PERMISSIONS.SETTINGS_MANAGE)
      || hasPermission(actor, PERMISSIONS.LOCATION_VIEW);
    if (!canRead) return Response.json({ error: "Tracking configuration access is not authorized." }, { status: 403 });
    return Response.json({ config: await trackingConfig() });
  } catch (error) {
    return jsonError(error, "Could not load tracking configuration.");
  }
}

async function upsertSetting(key: string, value: unknown, actorId: string): Promise<void> {
  const existing = await SystemSetting.findOne({ key });
  if (existing) {
    existing.value = value;
    existing.updatedBy = actorId;
    await existing.save();
    return;
  }
  await SystemSetting.create({ key, category: "location", value, description: "", updatedBy: actorId });
}

// Edit the team-wide tracking policy. Restricted to settings managers.
export async function PUT(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.SETTINGS_MANAGE);
    const body = await parseJsonBody(request, TrackingConfigBody);

    if (body.workHours) {
      // Zod cannot verify an IANA zone; reject an invalid one before it is stored.
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: body.workHours.timezone }).format(new Date());
      } catch {
        return Response.json({ error: "Work-hours timezone must be a valid IANA timezone such as Asia/Dhaka." }, { status: 400 });
      }
    }

    const changed: string[] = [];
    if (body.mode !== undefined) { await upsertSetting("location.tracking_mode", body.mode, actor.id); changed.push("mode"); }
    if (body.workHours !== undefined) { await upsertSetting("location.work_hours", body.workHours, actor.id); changed.push("work hours"); }
    if (body.geofences !== undefined) {
      // Assign stable ids to any new zones so the client can diff them.
      const geofences = body.geofences.map((fence, index) => ({
        id: fence.id?.trim() || `zone-${index + 1}`,
        name: fence.name,
        latitude: fence.latitude,
        longitude: fence.longitude,
        radiusMeters: fence.radiusMeters,
      }));
      await upsertSetting("location.geofences", geofences, actor.id);
      changed.push(`${geofences.length} geofence(s)`);
    }

    await audit({
      actorUserId: actor.id,
      action: "TRACKING_CONFIG_UPDATED",
      entityType: "SETTING",
      entityId: "location.tracking",
      detail: `Updated tracking configuration: ${changed.join(", ")}.`,
    });

    return Response.json({ config: await trackingConfig() });
  } catch (error) {
    return jsonError(error, "Could not update tracking configuration.");
  }
}
