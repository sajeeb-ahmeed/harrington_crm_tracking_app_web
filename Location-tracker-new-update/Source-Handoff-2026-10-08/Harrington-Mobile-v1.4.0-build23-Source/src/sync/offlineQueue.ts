import * as Crypto from "expo-crypto";
import { ApiError, apiJson } from "../api/client";
import { database } from "../storage/database";

export type OfflineMutationKind = "CHAT_MESSAGE" | "PROFILE_UPDATE";

export type OfflineMutation = {
  id: string;
  kind: OfflineMutationKind;
  path: string;
  method: "POST" | "PATCH";
  body: Record<string, unknown>;
  createdAt: string;
  attemptCount: number;
  lastError: string | null;
};

type MutationRow = {
  id: string;
  mutation_kind: OfflineMutationKind;
  request_path: string;
  request_method: "POST" | "PATCH";
  body_json: string;
  created_at: string;
  attempt_count: number;
  last_error: string | null;
};

const listeners = new Set<(event: { mutation: OfflineMutation; result: unknown }) => void>();
let activeFlush: Promise<{ synced: number; remaining: number }> | null = null;

const fromRow = (row: MutationRow): OfflineMutation => ({
  id: row.id,
  kind: row.mutation_kind,
  path: row.request_path,
  method: row.request_method,
  body: JSON.parse(row.body_json) as Record<string, unknown>,
  createdAt: row.created_at,
  attemptCount: row.attempt_count,
  lastError: row.last_error,
});

export const OfflineQueue = {
  enqueue(input: Omit<OfflineMutation, "id" | "createdAt" | "attemptCount" | "lastError"> & { id?: string }) {
    const id = input.id || Crypto.randomUUID();
    database.runSync(
      `INSERT OR REPLACE INTO pending_mutations
       (id, mutation_kind, request_path, request_method, body_json, created_at, attempt_count, last_error)
       VALUES (?, ?, ?, ?, ?, ?, 0, NULL)`,
      id,
      input.kind,
      input.path,
      input.method,
      JSON.stringify(input.body),
      new Date().toISOString(),
    );
    return id;
  },

  list(limit = 25): OfflineMutation[] {
    return database.getAllSync<MutationRow>(
      `SELECT id, mutation_kind, request_path, request_method, body_json, created_at, attempt_count, last_error
       FROM pending_mutations ORDER BY created_at ASC, id ASC LIMIT ?`,
      Math.max(1, Math.min(100, limit)),
    ).map(fromRow);
  },

  count(): number {
    return database.getFirstSync<{ count: number }>("SELECT COUNT(*) AS count FROM pending_mutations")?.count ?? 0;
  },

  delete(id: string) {
    database.runSync("DELETE FROM pending_mutations WHERE id = ?", id);
  },

  fail(id: string, message: string) {
    database.runSync(
      "UPDATE pending_mutations SET attempt_count = attempt_count + 1, last_error = ? WHERE id = ?",
      message.slice(0, 500),
      id,
    );
  },

  subscribe(listener: (event: { mutation: OfflineMutation; result: unknown }) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

async function executeFlush() {
  let synced = 0;
  for (const mutation of OfflineQueue.list()) {
    try {
      const result = await apiJson<unknown>(mutation.path, {
        method: mutation.method,
        body: JSON.stringify(mutation.body),
      });
      OfflineQueue.delete(mutation.id);
      synced += 1;
      for (const listener of listeners) listener({ mutation, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Sync failed.";
      OfflineQueue.fail(mutation.id, message);
      const terminal = error instanceof ApiError && [400, 403, 404, 410, 422].includes(error.status);
      if (terminal) {
        OfflineQueue.delete(mutation.id);
        continue;
      }
      break;
    }
  }
  return { synced, remaining: OfflineQueue.count() };
}

export function flushOfflineQueue() {
  if (!activeFlush) {
    activeFlush = executeFlush().finally(() => { activeFlush = null; });
  }
  return activeFlush;
}
