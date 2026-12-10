import { assessMobileRelease, getMobileReleasePolicy } from "@/lib/domain/mobile-release-policy";
import { jsonError } from "@/lib/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const policy = await getMobileReleasePolicy();
    const buildRaw = request.headers.get("x-harrington-build-number");
    const buildNumber = buildRaw && /^\d+$/.test(buildRaw) ? Number(buildRaw) : null;
    const runtimeVersion = request.headers.get("x-harrington-runtime-version")?.trim() || null;
    const updateId = request.headers.get("x-harrington-update-id")?.trim() || null;
    const assessment = assessMobileRelease({ buildNumber, runtimeVersion, updateId }, policy);
    return Response.json({
      policy,
      assessment,
      updateRequired: policy.enforcement === "REQUIRE_UPDATE" && assessment.nativeUpdateRequired,
      checkedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(error, "Could not load the mobile release policy.");
  }
}
