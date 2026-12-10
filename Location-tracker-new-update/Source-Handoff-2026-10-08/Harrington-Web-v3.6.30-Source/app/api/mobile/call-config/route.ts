import { getActor, requirePermission } from "@/lib/auth";
import { createResolvedCallConfig, inspectCallRelay } from "@/lib/domain/call-config";
import { PERMISSIONS } from "@/lib/permissions";
import { jsonError } from "@/lib/request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.CHAT_VIEW);
    const config = await createResolvedCallConfig(actor.id);
    const relay = await inspectCallRelay();
    return Response.json({ ...config, relayReady: config.relayReady && relay.dnsReady });
  } catch (error) {
    return jsonError(error, "Call configuration is unavailable.");
  }
}
