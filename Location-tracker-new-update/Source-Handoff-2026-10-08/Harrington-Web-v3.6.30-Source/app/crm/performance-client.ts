"use client";

type ClientPerformanceKind = "MAP_FAILURE" | "PHOTO_FAILURE" | "WEB_CLIENT";
const lastReported = new Map<string, number>();

export function reportClientPerformance(kind: ClientPerformanceKind, name: string, detail?: string, metadata?: Record<string, string | number | boolean | null>) {
  const key = `${kind}:${name}:${detail || ""}`;
  const now = Date.now();
  if (now - (lastReported.get(key) ?? 0) < 60_000) return;
  lastReported.set(key, now);
  void fetch("/api/performance-events", {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ events: [{ kind, name, success: false, detail: detail?.slice(0, 1_000), platform: "web", occurredAt: new Date().toISOString(), metadata }] }),
  }).catch(() => undefined);
}
