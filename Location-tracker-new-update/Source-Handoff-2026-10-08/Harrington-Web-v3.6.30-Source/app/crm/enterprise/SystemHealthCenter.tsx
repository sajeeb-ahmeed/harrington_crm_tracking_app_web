"use client";

import { Activity, AlertTriangle, CheckCircle2, Clock3, Database, Gauge, HardDrive, RefreshCw, Server, ShieldCheck, Smartphone, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Api, Notice } from "./contracts";
import { dateTime, StatusBadge } from "./shared";

type DurationSummary = { samples: number; averageMs: number; p95Ms: number; maximumMs: number };
type HealthSnapshot = {
  status: "HEALTHY" | "WATCH" | "ATTENTION";
  generatedAt: string;
  server: {
    uptimeSeconds: number;
    memoryMb: number;
    api: DurationSummary & { errors: number; slow: number; windowMinutes: number };
    database: DurationSummary & { failures: number; windowMinutes: number };
  };
  endpoints: Array<DurationSummary & { name: string; errors: number; slow: number }>;
  clients: { windowHours: number; total: number; byKind: Record<string, DurationSummary & { count: number; failures: number }> };
  recentFailures: Array<{ id: string; kind: string; name: string; detail: string | null; durationMs: number | null; statusCode: number | null; appVersion: string | null; buildNumber: number | null; platform: string; occurredAt: string }>;
  operations: {
    overall: "PASS" | "WARN" | "FAIL";
    generatedAt: string;
    release: { version: string; node: string; environment: string; uptimeSeconds: number };
    database: { latencyMs: number; engineVersion: string };
    relay: { provider: string; configured: boolean; dnsReady: boolean };
    backup: { verifiedAt: string | null; ageHours: number | null; maximumAgeHours: number };
    checks: Array<{ key: string; label: string; status: "PASS" | "WARN" | "FAIL"; detail: string }>;
  };
};

const duration = (seconds: number) => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
};

export function SystemHealthCenter({ api, notify }: { api: Api; notify: Notice }) {
  const [snapshot, setSnapshot] = useState<HealthSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (quiet = false) => {
    const { response, data } = await api("/api/system-health");
    if (response.ok) setSnapshot(data as HealthSnapshot);
    else if (!quiet) notify("error", String(data.error || "Could not load system health."));
    if (!quiet) setLoading(false);
  }, [api, notify]);

  useEffect(() => {
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(true), 30_000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [load]);

  const kinds = snapshot?.clients.byKind ?? {};
  return <section className="enterprise-panel span-two system-health-panel">
    <div className="panel-title-row">
      <div><h3>System health</h3><p>API, database, mobile and client reliability from privacy-safe operational telemetry.</p></div>
      <div className="system-health-actions">{snapshot && <StatusBadge value={snapshot.status} />}<button className="secondary-button small" onClick={() => { setLoading(true); void load(); }} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""} />Refresh</button></div>
    </div>
    {!snapshot ? <p className="field-roster-empty">{loading ? "Collecting system health…" : "System health is unavailable."}</p> : <>
      <div className="system-health-cards">
        <article><Gauge size={18} /><span><small>API p95 · 60 min</small><strong>{snapshot.server.api.p95Ms} ms</strong><em>{snapshot.server.api.samples} requests · {snapshot.server.api.errors} errors</em></span></article>
        <article><Database size={18} /><span><small>Database p95 · 60 min</small><strong>{snapshot.server.database.p95Ms} ms</strong><em>{snapshot.server.database.samples} probes · {snapshot.server.database.failures} failures</em></span></article>
        <article><Smartphone size={18} /><span><small>Mobile · 24 hours</small><strong>{kinds.MOBILE_CRASH?.count ?? 0} crashes</strong><em>{kinds.MOBILE_API?.count ?? 0} API samples · {kinds.MOBILE_SCREEN?.count ?? 0} screens</em></span></article>
        <article><Server size={18} /><span><small>Server process</small><strong>{snapshot.server.memoryMb} MB</strong><em>Up {duration(snapshot.server.uptimeSeconds)} · updated {dateTime(snapshot.generatedAt)}</em></span></article>
      </div>
      <section className="operations-readiness" aria-label="Production operations readiness">
        <header><div><h4><ShieldCheck size={16} />Production readiness</h4><p>Deployment, realtime, storage and recovery checks without exposing credentials.</p></div><StatusBadge value={snapshot.operations.overall} /></header>
        <div className="operations-release-strip"><span><Server size={14} />CRM {snapshot.operations.release.version}</span><span><Activity size={14} />{snapshot.operations.release.environment}</span><span><Database size={14} />DB {snapshot.operations.database.latencyMs} ms</span><span><HardDrive size={14} />{snapshot.operations.backup.verifiedAt ? `Backup verified ${dateTime(snapshot.operations.backup.verifiedAt)}` : "Backup verification pending"}</span></div>
        <div className="operations-check-grid">{snapshot.operations.checks.map((check) => <article className={check.status.toLowerCase()} key={check.key}>{check.status === "PASS" ? <CheckCircle2 size={16} /> : check.status === "FAIL" ? <TriangleAlert size={16} /> : <AlertTriangle size={16} />}<span><strong>{check.label}</strong><small>{check.detail}</small></span></article>)}</div>
      </section>
      <div className="system-health-detail-grid">
        <div>
          <h4><Clock3 size={15} />Slowest endpoints</h4>
          {snapshot.endpoints.length ? <div className="health-endpoint-list">{snapshot.endpoints.map((endpoint) => <article key={endpoint.name}><span><strong>{endpoint.name}</strong><small>{endpoint.samples} samples · {endpoint.slow} slow · {endpoint.errors} errors</small></span><b>{endpoint.p95Ms} ms</b></article>)}</div> : <p className="field-roster-empty">No API samples collected since this server started.</p>}
        </div>
        <div>
          <h4><AlertTriangle size={15} />Recent client failures</h4>
          {snapshot.recentFailures.length ? <div className="health-failure-list">{snapshot.recentFailures.slice(0, 8).map((event) => <article key={event.id}><Activity size={14} /><span><strong>{event.kind.replaceAll("_", " ")} · {event.name}</strong><small>{event.detail || `${event.statusCode || "No status"}${event.durationMs == null ? "" : ` · ${event.durationMs} ms`}`} · {dateTime(event.occurredAt)}</small></span></article>)}</div> : <p className="field-roster-empty">No crash, map, photo or client failures in the last 24 hours.</p>}
        </div>
      </div>
    </>}
  </section>;
}
