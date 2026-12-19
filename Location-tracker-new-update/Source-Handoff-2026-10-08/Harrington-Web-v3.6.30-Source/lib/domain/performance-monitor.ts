import { randomUUID } from "node:crypto";
import { PerformanceEvent, type PerformanceEventKind, type PerformanceEventRecord } from "@/db/models";

type ApiObservation = { path: string; method: string; durationMs: number; statusCode: number; occurredAt: number };
type DatabaseObservation = { durationMs: number; success: boolean; occurredAt: number };
type MonitorState = { api: ApiObservation[]; database: DatabaseObservation[] };

const globalMonitor = globalThis as typeof globalThis & { __harringtonPerformanceMonitor?: MonitorState };
const state = globalMonitor.__harringtonPerformanceMonitor ??= { api: [], database: [] };
const MAX_API_SAMPLES = 4_000;
const MAX_DB_SAMPLES = 720;

const boundedPush = <T>(items: T[], item: T, maximum: number) => {
  items.push(item);
  if (items.length > maximum) items.splice(0, items.length - maximum);
};

export function observeApiRequest(input: Omit<ApiObservation, "occurredAt"> & { occurredAt?: number }) {
  if (!input.path.startsWith("/api/") || input.path === "/api/system-health") return;
  boundedPush(state.api, { ...input, durationMs: Math.max(0, Math.round(input.durationMs)), occurredAt: input.occurredAt ?? Date.now() }, MAX_API_SAMPLES);
}

export function observeDatabaseProbe(durationMs: number, success: boolean) {
  boundedPush(state.database, { durationMs: Math.max(0, Math.round(durationMs)), success, occurredAt: Date.now() }, MAX_DB_SAMPLES);
}

export async function storeClientPerformanceEvents(input: {
  employeeId: string;
  events: Array<{
    id?: string;
    deviceId?: string | null;
    kind: PerformanceEventKind;
    name: string;
    durationMs?: number | null;
    statusCode?: number | null;
    success?: boolean;
    appVersion?: string | null;
    buildNumber?: number | null;
    platform?: string;
    detail?: string | null;
    metadata?: Record<string, unknown>;
    occurredAt?: string;
  }>;
}) {
  const records = input.events.slice(0, 50).map((event) => ({
    id: event.id || randomUUID(),
    employeeId: input.employeeId,
    deviceId: event.deviceId || null,
    kind: event.kind,
    name: event.name.slice(0, 180),
    durationMs: event.durationMs == null ? null : Math.max(0, Math.min(600_000, Math.round(event.durationMs))),
    statusCode: event.statusCode == null ? null : Math.max(0, Math.min(999, Math.round(event.statusCode))),
    success: event.success !== false,
    appVersion: event.appVersion?.slice(0, 40) || null,
    buildNumber: event.buildNumber == null ? null : Math.max(0, Math.round(event.buildNumber)),
    platform: String(event.platform || "unknown").slice(0, 30),
    detail: event.detail?.slice(0, 1_000) || null,
    metadata: sanitizeMetadata(event.metadata),
    occurredAt: validDate(event.occurredAt),
  }));
  // A phone resends a batch when our answer was lost. Reports that are already
  // stored count as delivered: answering 409 made the phone resend the same
  // batch for a week, which also held back every newer error and crash report.
  await Promise.all(records.map((record) => PerformanceEvent.create(record).catch((error: { code?: string; errno?: number }) => {
    if (error.code !== "ER_DUP_ENTRY" && error.errno !== 1062) throw error;
  })));
  return records.length;
}

function validDate(value?: string) {
  const parsed = value ? new Date(value) : new Date();
  const now = Date.now();
  return Number.isFinite(parsed.getTime()) && Math.abs(parsed.getTime() - now) <= 7 * 24 * 60 * 60_000 ? parsed : new Date();
}

function sanitizeMetadata(value?: Record<string, unknown>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value).slice(0, 12)) {
    const safeKey = key.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 50);
    if (!safeKey || /token|password|secret|authorization|cookie/i.test(safeKey)) continue;
    if (["string", "number", "boolean"].includes(typeof raw) || raw == null) result[safeKey] = typeof raw === "string" ? raw.slice(0, 300) : raw;
  }
  return result;
}

const percentile = (values: number[], fraction: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
};

const summarizeDurations = (durations: number[]) => ({
  samples: durations.length,
  averageMs: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : 0,
  p95Ms: percentile(durations, 0.95),
  maximumMs: durations.length ? Math.max(...durations) : 0,
});

export async function systemPerformanceSnapshot() {
  const now = Date.now();
  const hourAgo = now - 60 * 60_000;
  const dayAgo = new Date(now - 24 * 60 * 60_000);
  const api = state.api.filter((sample) => sample.occurredAt >= hourAgo);
  const database = state.database.filter((sample) => sample.occurredAt >= hourAgo);
  const client = await PerformanceEvent.find({ occurredAt: { $gte: dayAgo } }).sort({ occurredAt: -1 }).limit(1_500).lean<PerformanceEventRecord[]>();
  const endpointMap = new Map<string, ApiObservation[]>();
  for (const sample of api) {
    const key = `${sample.method} ${sample.path.split("?")[0]}`;
    endpointMap.set(key, [...(endpointMap.get(key) ?? []), sample]);
  }
  const endpoints = [...endpointMap.entries()].map(([name, samples]) => ({
    name,
    ...summarizeDurations(samples.map((sample) => sample.durationMs)),
    errors: samples.filter((sample) => sample.statusCode >= 500).length,
    slow: samples.filter((sample) => sample.durationMs >= 1_000).length,
  })).sort((left, right) => right.p95Ms - left.p95Ms).slice(0, 12);
  const byKind = Object.fromEntries((["MOBILE_API", "MOBILE_SCREEN", "MOBILE_CRASH", "MAP_FAILURE", "PHOTO_FAILURE", "WEB_CLIENT"] as PerformanceEventKind[]).map((kind) => {
    const rows = client.filter((event) => event.kind === kind);
    return [kind, { count: rows.length, failures: rows.filter((event) => !event.success).length, ...summarizeDurations(rows.flatMap((event) => event.durationMs == null ? [] : [event.durationMs])) }];
  }));
  const apiStats = summarizeDurations(api.map((sample) => sample.durationMs));
  const errorCount = api.filter((sample) => sample.statusCode >= 500).length;
  const slowCount = api.filter((sample) => sample.durationMs >= 1_000).length;
  const crashCount = client.filter((event) => event.kind === "MOBILE_CRASH").length;
  const failureCount = client.filter((event) => !event.success).length;
  const status = errorCount > 0 || crashCount > 0 ? "ATTENTION" : slowCount > 0 || failureCount > 0 ? "WATCH" : "HEALTHY";
  return {
    status,
    generatedAt: new Date(now).toISOString(),
    server: {
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      api: { ...apiStats, errors: errorCount, slow: slowCount, windowMinutes: 60 },
      database: { ...summarizeDurations(database.map((sample) => sample.durationMs)), failures: database.filter((sample) => !sample.success).length, windowMinutes: 60 },
    },
    endpoints,
    clients: { windowHours: 24, total: client.length, byKind },
    recentFailures: client.filter((event) => !event.success || event.kind === "MOBILE_CRASH").slice(0, 30).map((event) => ({
      id: event.id,
      employeeId: event.employeeId,
      deviceId: event.deviceId,
      kind: event.kind,
      name: event.name,
      durationMs: event.durationMs,
      statusCode: event.statusCode,
      appVersion: event.appVersion,
      buildNumber: event.buildNumber,
      platform: event.platform,
      detail: event.detail,
      occurredAt: event.occurredAt,
    })),
  };
}

export async function pruneClientPerformanceEvents(retentionDays = 30) {
  const days = Math.max(7, Math.min(365, Math.round(retentionDays)));
  return PerformanceEvent.deleteMany({ occurredAt: { $lt: new Date(Date.now() - days * 24 * 60 * 60_000) } });
}
