import { ensureDatabase } from "@/db/runtime";
import { errorFields, logger } from "@/lib/logger";
import { APP_VERSION } from "@/lib/release";

export const runtime = "nodejs";
export async function GET() {
  try {
    await ensureDatabase();
    return Response.json({ ok: true, service: "Harrington Sales & Marketing CRM", version: APP_VERSION, status: "available", timestamp: new Date().toISOString() });
  } catch (error) {
    logger.error(errorFields(error), "Health check failed");
    return Response.json({ ok: false, service: "Harrington Sales & Marketing CRM", version: APP_VERSION, status: "unavailable", timestamp: new Date().toISOString() }, { status: 503 });
  }
}
