import { PushDevice } from "@/db/models";
import { errorFields, logger } from "@/lib/logger";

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

type PushTarget = { id: string; expoPushToken: string };
type PushTicket = { status?: string; details?: { error?: string } };

/**
 * Hands the messages to Expo, one for each phone. Callers do not wait for the
 * result, so a refusal is written to the log here. Expo's own error text holds
 * the phone's push address; only its short error code is logged.
 */
async function deliver(devices: PushTarget[], message: Record<string, unknown>) {
  if (!devices.length) return { attempted: 0 };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Accept": "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(devices.map((device) => ({ to: device.expoPushToken, ...message }))),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Expo push service returned ${response.status}.`);
    const payload = await response.json() as { data?: PushTicket[] };
    const errorOf = (index: number) => {
      const ticket = payload.data?.[index];
      return ticket?.status === "ok" ? null : ticket?.details?.error || "Unknown";
    };
    const refused = devices.map((_, index) => errorOf(index)).filter((error) => error !== null);
    if (refused.length) logger.warn({ event: "push_refused", attempted: devices.length, errors: refused }, "Expo refused a push message.");
    const invalidIds = devices.filter((_, index) => errorOf(index) === "DeviceNotRegistered").map((device) => device.id);
    if (invalidIds.length) await PushDevice.updateMany({ id: { $in: invalidIds } }, { $set: { enabled: false } });
    return { attempted: devices.length, invalid: invalidIds.length };
  } catch (error) {
    logger.warn({ event: "push_failed", attempted: devices.length, ...errorFields(error) }, "A push message could not be sent.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendPushToUsers(userIds: string[], message: PushMessage, filter: CallAlertFilter = {}) {
  const devices = (await PushDevice.find({ userId: { $in: [...new Set(userIds)] }, enabled: true }).select("id expoPushToken callAlerts").lean())
    .filter((device) => matchesCallAlerts(device, filter));
  return deliver(devices, {
    sound: "default",
    title: message.title,
    body: message.body,
    data: message.data || {},
    priority: message.priority || "high",
    ...(message.channelId ? { channelId: message.channelId } : {}),
    ...(message.categoryId ? { categoryId: message.categoryId } : {}),
    ...(message.ttlSeconds ? { ttl: message.ttlSeconds } : {}),
  });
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
  return deliver(devices, { data, priority: "high", ttl: ttlSeconds, _contentAvailable: true });
}
