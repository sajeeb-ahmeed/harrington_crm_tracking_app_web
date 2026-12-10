import { getActor, requirePermission } from "@/lib/auth";
import { storeClientPerformanceEvents } from "@/lib/domain/performance-monitor";
import { PERMISSIONS } from "@/lib/permissions";
import { jsonError } from "@/lib/request";

export const runtime = "nodejs";

const KINDS = new Set(["MOBILE_API", "MOBILE_SCREEN", "MOBILE_CRASH", "MAP_FAILURE", "PHOTO_FAILURE", "WEB_CLIENT"]);

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_VIEW);
    const body = await request.json() as { events?: unknown[] };
    if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 50) throw new Error("Submit between 1 and 50 performance events.");
    const events = body.events.map((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Performance event is invalid.");
      const event = raw as Record<string, unknown>;
      const kind = String(event.kind || "").toUpperCase();
      const name = String(event.name || "").trim();
      if (!KINDS.has(kind)) throw new Error("Performance event kind is invalid.");
      if (!name || name.length > 180) throw new Error("Performance event name is invalid.");
      return { ...event, kind, name } as Parameters<typeof storeClientPerformanceEvents>[0]["events"][number];
    });
    const accepted = await storeClientPerformanceEvents({ employeeId: actor.id, events });
    return Response.json({ ok: true, accepted }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error, "Could not record performance telemetry.");
  }
}
