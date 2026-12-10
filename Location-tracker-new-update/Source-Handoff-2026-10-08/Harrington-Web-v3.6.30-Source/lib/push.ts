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

export async function sendPushToUsers(userIds: string[], message: PushMessage) {
  const devices = await PushDevice.find({ userId: { $in: [...new Set(userIds)] }, enabled: true }).select("id expoPushToken").lean();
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
