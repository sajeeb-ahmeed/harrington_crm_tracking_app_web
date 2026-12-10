import { randomUUID } from "node:crypto";
import { ActivityLog } from "@/db/models";

export async function audit(input: {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
  dedupeWindowMs?: number;
}): Promise<void> {
  const { dedupeWindowMs = 0, ...record } = input;
  if (dedupeWindowMs > 0) {
    const duplicate = await ActivityLog.findOne({
      actorUserId: record.actorUserId,
      action: record.action,
      entityType: record.entityType,
      entityId: record.entityId,
      createdAt: { $gte: new Date(Date.now() - dedupeWindowMs) },
    }).select("id").lean();
    if (duplicate) return;
  }
  await ActivityLog.create({ id: randomUUID(), ...record });
}
