import { randomUUID } from "node:crypto";
import { LocationDevice, PushDevice } from "@/db/models";
import { getActor } from "@/lib/auth";
import { jsonError } from "@/lib/request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    // Device registrations are always restricted to the signed-in user's data scope.
    const dataScope = { userId: actor.id };
    const url = new URL(request.url);
    const deviceId = String(url.searchParams.get("deviceId") || "").trim();
    const registered = deviceId
      ? Boolean(await PushDevice.exists({ ...dataScope, deviceId, enabled: true }))
      : false;
    return Response.json({ registered });
  } catch (error) {
    return jsonError(error, "Could not load mobile alert status.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    // A client may register or revoke only its own signed-in user's device.
    const dataScope = { userId: actor.id };
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "REGISTER").toUpperCase();
    const deviceId = String(body.deviceId || "").trim().slice(0, 191);
    if (!deviceId) return Response.json({ error: "Device identity is required." }, { status: 400 });
    if (action === "UNREGISTER") {
      await PushDevice.updateMany({ ...dataScope, deviceId }, { $set: { enabled: false, lastSeenAt: new Date() } });
      return Response.json({ registered: false });
    }
    const expoPushToken = String(body.expoPushToken || "").trim();
    if (!/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(expoPushToken)) {
      return Response.json({ error: "A valid Expo push token is required." }, { status: 400 });
    }
    const platform = String(body.platform || "").toLowerCase();
    if (platform !== "android" && platform !== "ios") return Response.json({ error: "Unsupported mobile platform." }, { status: 400 });
    // A company device can belong to only one signed-in employee at a time.
    // Disable stale registrations from a previous device handover before the
    // current account becomes the notification owner.
    await PushDevice.updateMany(
      { deviceId, userId: { $ne: actor.id }, enabled: true },
      { $set: { enabled: false, lastSeenAt: new Date() } },
    );
    await LocationDevice.updateOne(
      { employeeId: actor.id, deviceId },
      { $set: {
        appVersion: String(body.appVersion || "").slice(0, 40),
        buildNumber: Number(body.buildNumber) || null,
        runtimeVersion: String(body.runtimeVersion || "").slice(0, 80) || null,
        updateId: String(body.updateId || "").slice(0, 80) || null,
        updateChannel: String(body.updateChannel || "").slice(0, 80) || null,
        embeddedBundle: typeof body.embeddedBundle === "boolean" ? body.embeddedBundle : null,
        lastSeenAt: new Date(),
      } },
    );
    const callAlerts = platform === "android" ? Math.max(0, Math.min(100, Math.trunc(Number(body.callAlerts)) || 0)) : 0;
    const existing = await PushDevice.findOne({ ...dataScope, deviceId });
    if (existing) {
      await PushDevice.updateOne({ id: existing.id }, { $set: { expoPushToken, platform, callAlerts, appVersion: String(body.appVersion || "").slice(0, 30), buildNumber: Number(body.buildNumber) || null, enabled: true, lastSeenAt: new Date() } });
      return Response.json({ registered: true });
    }
    await PushDevice.create({ id: randomUUID(), userId: actor.id, deviceId, expoPushToken, platform, callAlerts, appVersion: String(body.appVersion || "").slice(0, 30), buildNumber: Number(body.buildNumber) || null, enabled: true, lastSeenAt: new Date() });
    return Response.json({ registered: true }, { status: 201 });
  } catch (error) {
    return jsonError(error, "Could not update mobile alerts.");
  }
}
