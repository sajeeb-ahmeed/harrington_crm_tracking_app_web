import { AsyncLocalStorage } from "node:async_hooks";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { assertRuntimeConfig, config, databaseUrl } from "@/lib/env";

export type SqlSession = { connection: PoolConnection };

const globalSql = globalThis as typeof globalThis & {
  __harringtonSqlPool?: Pool;
  __harringtonSqlReady?: boolean;
};

const txStore = new AsyncLocalStorage<PoolConnection>();

export function normalizeDatabaseHost(hostname: string): string {
  const trimmed = hostname.trim();
  const normalized = trimmed.toLowerCase();
  // Hostinger's Node build container can resolve `localhost` to IPv6 `::1`
  // while its local MySQL grant is bound to the IPv4 loopback. Normalize every
  // loopback spelling to the explicit production target so build and runtime
  // authentication cannot silently switch address families.
  if (normalized === "localhost" || normalized === "::1" || normalized === "[::1]") return "127.0.0.1";
  return trimmed;
}

function databaseConnectionSettings() {
  const url = new URL(databaseUrl());
  return {
    source: process.env.DATABASE_URL?.trim() ? "DATABASE_URL" : "DB_*",
    host: normalizeDatabaseHost(url.hostname),
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
  };
}

export function databaseConnectionTarget() {
  const settings = databaseConnectionSettings();
  return {
    source: settings.source,
    host: settings.host,
    port: settings.port,
    user: settings.user,
    database: settings.database,
  };
}

function pool(): Pool {
  if (!globalSql.__harringtonSqlPool) {
    assertRuntimeConfig();
    const settings = databaseConnectionSettings();
    globalSql.__harringtonSqlPool = mysql.createPool({
      host: settings.host,
      port: settings.port,
      user: settings.user,
      password: settings.password,
      database: settings.database,
      waitForConnections: true,
      connectionLimit: config.databasePoolSize,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10_000,
      timezone: "Z",
      charset: "utf8mb4",
      dateStrings: false,
      decimalNumbers: true,
    });
    // Never let a request wait MySQL's default 50 s for a row lock. Fail fast
    // (10 s) so withTransaction retries, and the phone's own retry still has
    // time left within its 20 s request timeout.
    const core = (globalSql.__harringtonSqlPool as unknown as { pool?: { on: (event: string, listener: (connection: { query: (sql: string) => unknown }) => void) => void } }).pool;
    core?.on("connection", (connection) => {
      connection.query("SET SESSION innodb_lock_wait_timeout = 10");
    });
  }
  return globalSql.__harringtonSqlPool;
}

export function activeConnection(): Pool | PoolConnection {
  return txStore.getStore() ?? pool();
}

export function hasActiveTransaction(): boolean {
  return Boolean(txStore.getStore());
}

export async function connectDatabase(): Promise<Pool> {
  const instance = pool();
  if (!globalSql.__harringtonSqlReady) {
    await instance.query("SELECT 1 AS ok");
    globalSql.__harringtonSqlReady = true;
    const { ensureMySqlSchema } = await import("@/db/sql-schema");
    await ensureMySqlSchema();
    const { ensureEnterpriseDefaults } = await import("@/db/enterprise-defaults");
    await ensureEnterpriseDefaults();
    const { ensureAutomaticSuperAdmin } = await import("@/db/automatic-superadmin");
    await ensureAutomaticSuperAdmin();
    if (config.autoSeed) {
      const { seedDatabase } = await import("@/db/seed");
      await seedDatabase({ resetPasswords: false });
    }
  }
  return instance;
}

export async function disconnectDatabase(): Promise<void> {
  if (globalSql.__harringtonSqlPool) await globalSql.__harringtonSqlPool.end();
  globalSql.__harringtonSqlPool = undefined;
  globalSql.__harringtonSqlReady = false;
}

// InnoDB reports a deadlock (1213) or lock wait timeout (1205) when many
// employees check in or save consent at the same moment (the morning rush on
// one office network). The transaction was rolled back, so running it again is
// safe; before this the request failed with HTTP 500 and the phone showed
// "check-in failed".
const RETRYABLE_TRANSACTION_ERRORS = new Set([1213, 1205]);
const TRANSACTION_ATTEMPTS = 6;

function retryableTransactionError(error: unknown): boolean {
  const errno = error && typeof error === "object" && "errno" in error ? Number((error as { errno?: unknown }).errno) : NaN;
  return RETRYABLE_TRANSACTION_ERRORS.has(errno);
}

export async function withTransaction<T>(work: (session: SqlSession) => Promise<T>): Promise<T> {
  await connectDatabase();
  for (let attempt = 1; ; attempt += 1) {
    const connection = await pool().getConnection();
    try {
      await connection.beginTransaction();
      const result = await txStore.run(connection, () => work({ connection }));
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      if (attempt >= TRANSACTION_ATTEMPTS || !retryableTransactionError(error)) throw error;
    } finally {
      connection.release();
    }
    await new Promise((resolve) => setTimeout(resolve, 40 * attempt + Math.floor(Math.random() * 120)));
  }
}

export async function databaseHealth(): Promise<{ database: string; version: string; host: string }> {
  const connection = activeConnection();
  const [rows] = await connection.query<RowDataPacket[]>("SELECT DATABASE() AS db, VERSION() AS version, @@hostname AS host");
  return { database: String(rows[0]?.db ?? ""), version: String(rows[0]?.version ?? ""), host: String(rows[0]?.host ?? "") };
}

// Compatibility exports while route imports are migrated gradually.
export const connectMongo = connectDatabase;
export const disconnectMongo = disconnectDatabase;
