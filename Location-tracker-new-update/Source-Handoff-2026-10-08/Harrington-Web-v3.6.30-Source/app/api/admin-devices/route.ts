import { AttendanceSession, LocationDevice, PushDevice, SystemSetting, User } from "@/db/models";
import { audit } from "@/lib/audit";
import { getActor, requirePermission } from "@/lib/auth";
import { assessMobileRelease, getMobileReleasePolicy } from "@/lib/domain/mobile-release-policy";
import { PERMISSIONS } from "@/lib/permissions";
import { jsonError, requestIp } from "@/lib/request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.SETTINGS_MANAGE);
    const [policy, devices, openAttendance, pushDevices] = await Promise.all([
      getMobileReleasePolicy(),
      LocationDevice.find().sort({ lastSeenAt: -1 }).lean(),
      AttendanceSession.find({ status: "OPEN" }).select("employeeId deviceId checkInTime").lean(),
      PushDevice.find({ enabled: true }).sort({ lastSeenAt: -1 }).lean(),
    ]);
    const employeeIds = [...new Set(devices.map((device) => device.employeeId))];
    const users = employeeIds.length
      ? await User.find({ id: { $in: employeeIds } }).select("id name employeeId email phone photoKey designation department status").lean()
      : [];
    const userById = new Map(users.map((user) => [user.id, user]));
    const attendanceByDevice = new Map(openAttendance.map((row) => [`${row.employeeId}:${row.deviceId || ""}`, row]));
    const pushByDevice = new Map(pushDevices.map((row) => [`${row.userId}:${row.deviceId}`, row]));
    const now = Date.now();
    const rows = devices.map((device) => {
      const release = assessMobileRelease(device, policy);
      const lastSeenAt = new Date(device.lastSeenAt).getTime();
      const online = Number.isFinite(lastSeenAt) && now - lastSeenAt <= 2 * 60_000;
      const attendance = attendanceByDevice.get(`${device.employeeId}:${device.deviceId}`) ?? null;
      const push = pushByDevice.get(`${device.employeeId}:${device.deviceId}`) ?? null;
      return {
        ...device,
        employee: userById.get(device.employeeId) ?? null,
        checkedIn: Boolean(attendance),
        checkInTime: attendance?.checkInTime ?? null,
        online,
        pushRegistered: Boolean(push),
        pushLastSeenAt: push?.lastSeenAt ?? null,
        release,
      };
    });
    return Response.json({
      policy,
      summary: {
        total: rows.length,
        online: rows.filter((row) => row.online).length,
        checkedIn: rows.filter((row) => row.checkedIn).length,
        current: rows.filter((row) => row.release.compliant).length,
        otaPending: rows.filter((row) => row.release.otaPending).length,
        nativeUpdateRequired: rows.filter((row) => row.release.nativeUpdateRequired).length,
        attention: rows.filter((row) => !row.foregroundPermission || !row.backgroundPermission || !row.locationServicesEnabled || row.backgroundRestricted === true).length,
      },
      devices: rows,
      generatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(error, "Could not load device and release control.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.SETTINGS_MANAGE);
    const body = await request.json() as Record<string, unknown>;
    const minimumBuild = Number(body.minimumBuild);
    const currentAppVersion = version(body.currentAppVersion, "Current app version");
    const currentRuntimeVersion = version(body.currentRuntimeVersion, "Current runtime version");
    const latestUpdateId = optionalUuid(body.latestUpdateId);
    const androidApkUrl = optionalHttps(body.androidApkUrl);
    const enforcement = String(body.enforcement || "WARN").trim().toUpperCase();
    if (!Number.isInteger(minimumBuild) || minimumBuild < 1 || minimumBuild > 100000) throw new Error("Minimum build must be between 1 and 100000.");
    if (!["WARN", "REQUIRE_UPDATE"].includes(enforcement)) throw new Error("Update enforcement must be WARN or REQUIRE_UPDATE.");
    if (enforcement === "REQUIRE_UPDATE" && !androidApkUrl) throw new Error("Configure a signed HTTPS APK URL before requiring updates.");
    const values = new Map<string, unknown>([
      ["mobile.minimum_supported_build", minimumBuild],
      ["mobile.current_app_version", currentAppVersion],
      ["mobile.current_runtime_version", currentRuntimeVersion],
      ["mobile.latest_update_id", latestUpdateId],
      ["mobile.latest_android_apk_url", androidApkUrl],
      ["mobile.update_enforcement", enforcement],
    ]);
    await Promise.all([...values].map(([key, value]) => SystemSetting.updateOne({ key }, { $set: { value, updatedBy: actor.id } })));
    await audit({
      actorUserId: actor.id,
      action: "MOBILE_RELEASE_POLICY_UPDATED",
      entityType: "SYSTEM_SETTING",
      entityId: "mobile.release_policy",
      detail: `Updated mobile release policy: build ${minimumBuild}, app ${currentAppVersion}, runtime ${currentRuntimeVersion}, enforcement ${enforcement}.`,
      ip: requestIp(request),
      userAgent: request.headers.get("user-agent"),
      metadata: Object.fromEntries(values),
    });
    return Response.json({ ok: true, policy: await getMobileReleasePolicy() });
  } catch (error) {
    return jsonError(error, "Could not update the mobile release policy.");
  }
}

function version(value: unknown, label: string) {
  const result = String(value || "").trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(result)) throw new Error(`${label} must use semantic versioning.`);
  return result;
}

function optionalUuid(value: unknown) {
  const result = String(value || "").trim();
  if (result && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result)) throw new Error("Latest update ID must be a valid UUID.");
  return result;
}

function optionalHttps(value: unknown) {
  const result = String(value || "").trim();
  if (!result) return "";
  const parsed = new URL(result);
  if (parsed.protocol !== "https:") throw new Error("Android APK URL must use HTTPS.");
  return result;
}
