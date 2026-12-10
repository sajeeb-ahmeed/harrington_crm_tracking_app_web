function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required. Copy .env.example to .env.local and configure it.`);
  return value;
}

function integer(name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be a whole number between ${minimum} and ${maximum}.`);
  }
  return value;
}

function decimal(name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be a number between ${minimum} and ${maximum}.`);
  }
  return value;
}

function csv(name: string, fallback: string): string[] {
  const values = (process.env[name]?.trim() || fallback).split(",").map((value) => value.trim()).filter(Boolean);
  if (!values.length) throw new Error(`${name} must contain at least one value.`);
  return [...new Set(values)];
}

export function databaseUrl(): string {
  const direct = process.env.DATABASE_URL?.trim();
  if (direct) return direct;
  const host = process.env.DB_HOST?.trim() || "127.0.0.1";
  const port = process.env.DB_PORT?.trim() || "3306";
  const user = required("DB_USER");
  const password = required("DB_PASSWORD");
  const name = required("DB_NAME");
  return `mysql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(name)}`;
}

export const config = {
  databaseName: process.env.DB_NAME?.trim() || "u750252742_harrington",
  databasePoolSize: integer("DB_POOL_SIZE", 10, 2, 30),
  sessionSecret:
    process.env.SESSION_SECRET?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : "harrington-development-session-secret-change-before-production"),
  sessionMaxAgeSeconds: integer("SESSION_MAX_AGE_SECONDS", 8 * 60 * 60, 300, 30 * 24 * 60 * 60),
  allowLocalAuth: process.env.ALLOW_LOCAL_AUTH !== "false",
  legacySessionCompat: process.env.LEGACY_SESSION_COMPAT === "true",
  autoSeed: process.env.NODE_ENV !== "production" && process.env.AUTO_SEED === "true",
  maxProfilePhotoBytes: integer("MAX_PROFILE_PHOTO_BYTES", 2 * 1024 * 1024, 32 * 1024, 10 * 1024 * 1024),
  accessTokenTtlSeconds: integer("ACCESS_TOKEN_TTL_SECONDS", 30 * 60, 300, 24 * 60 * 60),
  refreshTokenTtlDays: integer("REFRESH_TOKEN_TTL_DAYS", 30, 1, 365),
  allowedOrigins: csv("ALLOWED_ORIGINS", "http://localhost:3000"),
  trustProxyHops: integer("TRUST_PROXY_HOPS", 0, 0, 10),
  loginRateLimitWindowMinutes: integer("LOGIN_RATE_LIMIT_WINDOW_MINUTES", 15, 1, 1440),
  loginIdentityFailureLimit: integer("LOGIN_IDENTITY_FAILURE_LIMIT", 10, 5, 100),
  loginNetworkFailureLimit: integer("LOGIN_NETWORK_FAILURE_LIMIT", 120, 20, 1000),
  strictOriginCheck: process.env.STRICT_ORIGIN_CHECK !== "false" && process.env.NODE_ENV === "production",
  socketPath: process.env.SOCKET_PATH?.trim() || "/socket.io",
  locationTrackingIntervalSeconds: integer("LOCATION_TRACKING_INTERVAL_SECONDS", 5, 5, 3600),
  locationMinimumMovementMeters: decimal("LOCATION_MINIMUM_MOVEMENT_METERS", 10, 0, 10000),
  locationRetentionDays: integer("LOCATION_RETENTION_DAYS", 90, 1, 3650),
  trackingWatchdogIntervalSeconds: integer("TRACKING_WATCHDOG_INTERVAL_SECONDS", 15, 10, 300),
  trackingWatchdogStaleSeconds: integer("TRACKING_WATCHDOG_STALE_SECONDS", 120, 30, 3600),
  trackingIncidentEscalationSeconds: integer("TRACKING_INCIDENT_ESCALATION_SECONDS", 600, 60, 86400),
  minimumFieldAppBuild: integer("MINIMUM_FIELD_APP_BUILD", 24, 1, 100000),
  enterpriseDemoSeed: process.env.ENTERPRISE_DEMO_SEED === "true",
};

export function assertRuntimeConfig(): void {
  databaseUrl();
  if (process.env.NODE_ENV === "production" && !process.env.ALLOWED_ORIGINS?.trim()) {
    throw new Error("ALLOWED_ORIGINS must be explicitly configured in production.");
  }
  if (!config.databaseName || !/^[A-Za-z0-9_.-]{1,120}$/.test(config.databaseName)) {
    throw new Error("DB_NAME must contain only letters, numbers, dots, underscores, or hyphens.");
  }
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters.");
  }
  if (!config.socketPath.startsWith("/") || config.socketPath.includes("?")) {
    throw new Error("SOCKET_PATH must be an absolute path such as /socket.io.");
  }
  for (const origin of config.allowedOrigins) {
    let parsed: URL;
    try { parsed = new URL(origin); }
    catch { throw new Error(`ALLOWED_ORIGINS contains an invalid origin: ${origin}`); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      throw new Error(`ALLOWED_ORIGINS must contain origins only, without paths: ${origin}`);
    }
  }
}
