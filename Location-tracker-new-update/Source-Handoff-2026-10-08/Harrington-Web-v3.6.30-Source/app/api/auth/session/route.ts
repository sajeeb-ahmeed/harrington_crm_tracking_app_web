import { getActor } from "@/lib/auth";
import { jsonError } from "@/lib/request";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    return Response.json({ actor }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error, "Could not read the current session.");
  }
}
