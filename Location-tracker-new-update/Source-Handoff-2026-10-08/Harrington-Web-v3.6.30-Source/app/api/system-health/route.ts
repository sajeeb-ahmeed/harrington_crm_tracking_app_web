import { getActor, requirePermission } from "@/lib/auth";
import { systemPerformanceSnapshot } from "@/lib/domain/performance-monitor";
import { productionReadinessSnapshot } from "@/lib/domain/production-readiness";
import { PERMISSIONS } from "@/lib/permissions";
import { jsonError } from "@/lib/request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.AUDIT_LOGS_VIEW);
    const [performance, operations] = await Promise.all([systemPerformanceSnapshot(), productionReadinessSnapshot()]);
    return Response.json({ ...performance, operations }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(error, "Could not load system health.");
  }
}
