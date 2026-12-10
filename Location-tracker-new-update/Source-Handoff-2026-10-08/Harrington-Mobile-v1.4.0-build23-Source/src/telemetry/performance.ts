import * as Crypto from "expo-crypto";
import { DevicePreferences, Session } from "../auth/session";
import { ENV } from "../config/env";
import { database } from "../storage/database";

export type PerformanceKind = "MOBILE_API" | "MOBILE_SCREEN" | "MOBILE_CRASH" | "MAP_FAILURE" | "PHOTO_FAILURE";
type EventInput = { kind: PerformanceKind; name: string; durationMs?: number | null; statusCode?: number | null; success?: boolean; detail?: string | null; metadata?: Record<string, string | number | boolean | null> };
type EventRow = { id: string; event_kind: PerformanceKind; event_name: string; duration_ms: number | null; status_code: number | null; success: number; detail: string | null; metadata_json: string | null; occurred_at: string };

let flushing: Promise<void> | null = null;

export function recordPerformance(input: EventInput) {
  try {
    database.runSync(
      `INSERT OR REPLACE INTO performance_events
       (id, event_kind, event_name, duration_ms, status_code, success, detail, metadata_json, occurred_at, attempt_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      Crypto.randomUUID(),
      input.kind,
      input.name.slice(0, 180),
      input.durationMs == null ? null : Math.max(0, Math.min(600_000, Math.round(input.durationMs))),
      input.statusCode == null ? null : Math.round(input.statusCode),
      input.success === false ? 0 : 1,
      input.detail?.slice(0, 1_000) || null,
      input.metadata ? JSON.stringify(input.metadata) : null,
      new Date().toISOString(),
    );
    database.runSync("DELETE FROM performance_events WHERE occurred_at < ?", new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString());
  } catch {
    // Telemetry must never interrupt employee work.
  }
}

export function flushPerformanceEvents() {
  if (flushing) return flushing;
  // Storage failures must not become unhandled rejections from app lifecycle
  // or the crash handler itself.
  flushing = executeFlush().catch(() => undefined).finally(() => { flushing = null; });
  return flushing;
}

async function executeFlush() {
  const access = Session.getAccess();
  if (!access) return;
  const rows = database.getAllSync<EventRow>(
    `SELECT id, event_kind, event_name, duration_ms, status_code, success, detail, metadata_json, occurred_at
     FROM performance_events ORDER BY occurred_at ASC LIMIT 40`,
  );
  if (!rows.length) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const deviceId = await DevicePreferences.getDeviceId();
    const response = await fetch(`${ENV.BASE_URL}/api/performance-events`, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json", "X-Client-Platform": "native" },
      body: JSON.stringify({ events: rows.map((row) => ({
        id: row.id,
        deviceId,
        kind: row.event_kind,
        name: row.event_name,
        durationMs: row.duration_ms,
        statusCode: row.status_code,
        success: row.success === 1,
        detail: row.detail,
        metadata: row.metadata_json ? JSON.parse(row.metadata_json) : {},
        occurredAt: row.occurred_at,
        appVersion: ENV.APP_VERSION,
        buildNumber: ENV.BUILD_NUMBER,
        platform: "android",
      })) }),
    });
    if (!response.ok) throw new Error(`Telemetry delivery failed (${response.status}).`);
    const placeholders = rows.map(() => "?").join(",");
    database.runSync(`DELETE FROM performance_events WHERE id IN (${placeholders})`, ...rows.map((row) => row.id));
  } catch {
    const placeholders = rows.map(() => "?").join(",");
    database.runSync(`UPDATE performance_events SET attempt_count = attempt_count + 1 WHERE id IN (${placeholders})`, ...rows.map((row) => row.id));
  } finally {
    clearTimeout(timeout);
  }
}

export function installGlobalCrashTelemetry() {
  const runtime = globalThis as typeof globalThis & { ErrorUtils?: { getGlobalHandler?: () => (error: Error, isFatal?: boolean) => void; setGlobalHandler?: (handler: (error: Error, isFatal?: boolean) => void) => void } };
  const previous = runtime.ErrorUtils?.getGlobalHandler?.();
  if (!runtime.ErrorUtils?.setGlobalHandler) return () => undefined;
  const handler = (error: Error, isFatal?: boolean) => {
    recordPerformance({ kind: "MOBILE_CRASH", name: isFatal ? "fatal-js-error" : "js-error", success: false, detail: `${error.name}: ${error.message}`.slice(0, 1_000) });
    void flushPerformanceEvents();
    previous?.(error, isFatal);
  };
  runtime.ErrorUtils.setGlobalHandler(handler);
  return () => { if (previous) runtime.ErrorUtils?.setGlobalHandler?.(previous); };
}
