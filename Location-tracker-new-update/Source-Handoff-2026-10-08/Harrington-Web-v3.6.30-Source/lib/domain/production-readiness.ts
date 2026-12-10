import { constants } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import { connectDatabase, databaseHealth } from "@/db/mysql";
import { inspectCallRelay } from "@/lib/domain/call-config";
import { config } from "@/lib/env";
import { APP_VERSION } from "@/lib/release";

export type ReadinessStatus = "PASS" | "WARN" | "FAIL";
export type ReadinessCheck = { key: string; label: string; status: ReadinessStatus; detail: string };

const backupMaximumAgeHours = () => {
  const parsed = Number(process.env.BACKUP_MAX_AGE_HOURS || 24);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(720, Math.round(parsed))) : 24;
};

const backupCheck = (): ReadinessCheck & { verifiedAt: string | null; ageHours: number | null } => {
  const raw = process.env.BACKUP_LAST_VERIFIED_AT?.trim() || "";
  const verifiedAt = raw ? new Date(raw) : null;
  if (!verifiedAt || Number.isNaN(verifiedAt.getTime())) {
    return { key: "backup", label: "Verified backup", status: "WARN", detail: "No verified backup timestamp is configured.", verifiedAt: null, ageHours: null };
  }
  const ageHours = Math.max(0, (Date.now() - verifiedAt.getTime()) / 3_600_000);
  const maximumAge = backupMaximumAgeHours();
  return ageHours <= maximumAge
    ? { key: "backup", label: "Verified backup", status: "PASS", detail: `Last verified ${Math.round(ageHours)}h ago; target is within ${maximumAge}h.`, verifiedAt: verifiedAt.toISOString(), ageHours: Math.round(ageHours * 10) / 10 }
    : { key: "backup", label: "Verified backup", status: "WARN", detail: `Last verified ${Math.round(ageHours)}h ago; target is within ${maximumAge}h.`, verifiedAt: verifiedAt.toISOString(), ageHours: Math.round(ageHours * 10) / 10 };
};

async function uploadStorageCheck(): Promise<ReadinessCheck> {
  const configured = process.env.UPLOAD_ROOT?.trim() || "storage/uploads";
  const target = path.resolve(/* turbopackIgnore: true */ process.cwd(), configured);
  try {
    await access(target, constants.R_OK | constants.W_OK);
    return { key: "uploads", label: "Upload storage", status: "PASS", detail: "Profile and chat storage is readable and writable." };
  } catch {
    return { key: "uploads", label: "Upload storage", status: "WARN", detail: "Upload storage is unavailable or not writable; verify the cPanel persistent path." };
  }
}

export async function productionReadinessSnapshot() {
  const databaseStartedAt = performance.now();
  await connectDatabase();
  const database = await databaseHealth();
  const databaseLatencyMs = Math.max(0, Math.round(performance.now() - databaseStartedAt));
  const [relay, uploads] = await Promise.all([inspectCallRelay(), uploadStorageCheck()]);
  const backup = backupCheck();
  const production = process.env.NODE_ENV === "production";
  const secureOrigins = config.allowedOrigins.every((origin) => new URL(origin).protocol === "https:");
  const checks: ReadinessCheck[] = [
    { key: "database", label: "Database", status: database.database ? "PASS" : "FAIL", detail: database.database ? `Connected in ${databaseLatencyMs}ms · MariaDB/MySQL ${database.version}.` : "Database connection is unavailable." },
    { key: "origin", label: "Secure application origin", status: !production || secureOrigins ? "PASS" : "FAIL", detail: production ? `${config.allowedOrigins.length} HTTPS origin${config.allowedOrigins.length === 1 ? "" : "s"} authorized.` : "Development environment; production HTTPS enforcement is not active." },
    { key: "sessions", label: "Session security", status: config.sessionSecret.length >= 32 && config.strictOriginCheck ? "PASS" : production ? "FAIL" : "WARN", detail: config.strictOriginCheck ? "Signed sessions and same-origin mutation checks are enabled." : "Strict origin verification is disabled." },
    { key: "realtime", label: "Call relay", status: relay.configured && relay.dnsReady ? "PASS" : "FAIL", detail: relay.configured ? `${relay.provider} relay ${relay.dnsReady ? "is DNS-ready" : "cannot currently resolve"}.` : "No authenticated TURN relay is configured." },
    { key: "tracking", label: "Tracking recovery", status: config.locationTrackingIntervalSeconds === 5 ? "PASS" : "WARN", detail: `${config.locationTrackingIntervalSeconds}s location cadence · ${config.trackingWatchdogStaleSeconds}s stale threshold.` },
    { key: "retention", label: "Location retention", status: config.locationRetentionDays >= 30 ? "PASS" : "WARN", detail: `${config.locationRetentionDays} days of configured location evidence retention.` },
    uploads,
    backup,
  ];
  const overall: ReadinessStatus = checks.some((check) => check.status === "FAIL") ? "FAIL" : checks.some((check) => check.status === "WARN") ? "WARN" : "PASS";
  return {
    overall,
    generatedAt: new Date().toISOString(),
    release: { version: APP_VERSION, node: process.version, environment: process.env.NODE_ENV || "development", uptimeSeconds: Math.round(process.uptime()) },
    database: { latencyMs: databaseLatencyMs, engineVersion: database.version },
    relay: { provider: relay.provider, configured: relay.configured, dnsReady: relay.dnsReady },
    backup: { verifiedAt: backup.verifiedAt, ageHours: backup.ageHours, maximumAgeHours: backupMaximumAgeHours() },
    checks,
  };
}
