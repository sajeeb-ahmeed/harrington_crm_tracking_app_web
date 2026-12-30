import { randomUUID } from "node:crypto";
import { Notification } from "@/db/models";
import { emitRealtime } from "@/lib/realtime";
import { sendPushToUsers } from "@/lib/push";

export async function createNotification(input: {
  userId: string;
  type: string;
  title: string;
  message: string;
  priority?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  actionUrl?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** false: web panel only, for events too frequent or too technical for a phone. */
  push?: false | {
    /** "high" wakes a sleeping phone. Without it Android may hold the notification back until the phone is used. */
    priority?: "high";
    body?: string;
    data?: Record<string, unknown>;
    channelId?: string;
    categoryId?: string;
    ttlSeconds?: number;
  };
}) {
  const notification = await Notification.create({
    id: randomUUID(),
    userId: input.userId,
    type: input.type,
    title: input.title,
    message: input.message,
    priority: input.priority ?? "MEDIUM",
    actionUrl: input.actionUrl ?? null,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    readAt: null,
    createdAt: new Date(),
  });
  const payload = notification.toObject();
  emitRealtime("notification:new", payload, [`user:${input.userId}`]);
  if (input.push === false) return payload;
  void sendPushToUsers([input.userId], {
    title: input.title,
    body: input.push?.body ?? input.message,
    data: {
      type: input.type,
      actionUrl: input.actionUrl ?? null,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      ...(input.push?.data || {}),
    },
    priority: input.push?.priority ?? (input.priority === "CRITICAL" || input.priority === "HIGH" ? "high" : "default"),
    channelId: input.push?.channelId,
    categoryId: input.push?.categoryId,
    ttlSeconds: input.push?.ttlSeconds,
  }).catch(() => ({ attempted: 0 }));
  return payload;
}

export async function notifyUsers(userIds: string[], input: Omit<Parameters<typeof createNotification>[0], "userId">) {
  return Promise.all([...new Set(userIds)].map((userId) => createNotification({ userId, ...input })));
}
