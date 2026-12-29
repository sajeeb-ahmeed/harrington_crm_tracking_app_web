import { PushDevice } from "@/db/models";

type PushMessage = {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  priority?: "default" | "normal" | "high";
  channelId?: string;
  categoryId?: string;
  ttlSeconds?: number;
};

const endpoint = "https://exp.host/--/api/v2/push/send";

/** Restricts a message to phones that ring by themselves from a silent message, or to the others. */
type CallAlertFilter = { ringsBySilentPush?: boolean };

const matchesCallAlerts = (device: { callAlerts?: number }, filter: CallAlertFilter) =>
  filter.ringsBySilentPush === undefined || filter.ringsBySilentPush === Number(device.callAlerts || 0) >= 1;

export async function sendPushToUsers(userIds: string[], message: PushMessage, filter: CallAlertFilter = {}) {
  const devices = (await PushDevice.find({ userId: { $in: [...new Set(userIds)] }, enabled: true }).select("id expoPushToken callAlerts").lean())
    .filter((device) => matchesCallAlerts(device, filter));
  if (!devices.length) return { attempted: 0 };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Accept": "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(devices.map((device) => ({
        to: device.expoPushToken,
        sound: "default",
        title: message.title,
        body: message.body,
        data: message.data || {},
        priority: message.priority || "high",
        ...(message.channelId ? { channelId: message.channelId } : {}),
        ...(message.categoryId ? { categoryId: message.categoryId } : {}),
        ...(message.ttlSeconds ? { ttl: message.ttlSeconds } : {}),
      }))),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Expo push service returned ${response.status}.`);
    const payload = await response.json() as { data?: Array<{ status?: string; details?: { error?: string } }> };
    const invalidIds = devices.filter((device, index) => payload.data?.[index]?.details?.error === "DeviceNotRegistered").map((device) => device.id);
    if (invalidIds.length) await PushDevice.updateMany({ id: { $in: invalidIds } }, { $set: { enabled: false } });
    return { attempted: devices.length, invalid: invalidIds.length };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * A data-only, high-priority message: nothing appears on the phone. Android
 * starts the app's background notification task for it, even when the app was
 * stopped, so a checked-in phone that went quiet can restart its tracking and
 * send what it has. A short time-to-live drops a wake that could only arrive
 * after it no longer matters.
 */
export async function sendSilentPushToUsers(
  userIds: string[],
  data: Record<string, unknown>,
  { deviceId, ttlSeconds = 120, ...filter }: { deviceId?: string; ttlSeconds?: number } & CallAlertFilter = {},
) {
  const devices = (await PushDevice.find({ userId: { $in: [...new Set(userIds)] }, enabled: true, ...(deviceId ? { deviceId } : {}) }).select("id expoPushToken callAlerts").lean())
    .filter((device) => matchesCallAlerts(device, filter));
  if (!devices.length) return { attempted: 0 };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Accept": "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(devices.map((device) => ({
        to: device.expoPushToken,
        data,
        priority: "high",
        ttl: ttlSeconds,
        _contentAvailable: true,
      }))),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Expo push service returned ${response.status}.`);
    const payload = await response.json() as { data?: Array<{ status?: string; details?: { error?: string } }> };
    const invalidIds = devices.filter((device, index) => payload.data?.[index]?.details?.error === "DeviceNotRegistered").map((device) => device.id);
    if (invalidIds.length) await PushDevice.updateMany({ id: { $in: invalidIds } }, { $set: { enabled: false } });
    return { attempted: devices.length, invalid: invalidIds.length };
  } finally {
    clearTimeout(timeout);
  }
}
