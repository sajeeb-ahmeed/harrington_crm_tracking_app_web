import { config } from "../lib/env";

const SAFE_DATABASE_PATTERN = /(^|[-_.])(qa|test|testing|staging|stage|dev|development|local|sandbox)([-_.]|$)/i;

export function assertQaDatabase(purpose: string): void {
  const explicit = process.env.ALLOW_QA_MUTATIONS === "true";
  if (explicit || SAFE_DATABASE_PATTERN.test(config.databaseName)) return;
  throw new Error(
    `${purpose} can modify data and is blocked for database “${config.databaseName}”. ` +
    "Use a dedicated QA/test database or set ALLOW_QA_MUTATIONS=true only after confirming the target is disposable.",
  );
}

export function assertDemoSeedAllowed(): void {
  const explicit = process.env.ALLOW_DEMO_SEED === "true";
  if (explicit || SAFE_DATABASE_PATTERN.test(config.databaseName)) return;
  throw new Error(
    `Demo seeding is blocked for database “${config.databaseName}”. ` +
    "Use a dedicated QA/test database or explicitly set ALLOW_DEMO_SEED=true after taking a backup.",
  );
}

export function sanitizedDatabaseSummary(): { database: string; environment: string; mutationGuard: "QA_NAME" | "EXPLICIT" | "BLOCKED" } {
  return {
    database: config.databaseName,
    environment: process.env.NODE_ENV || "development",
    mutationGuard: process.env.ALLOW_QA_MUTATIONS === "true"
      ? "EXPLICIT"
      : SAFE_DATABASE_PATTERN.test(config.databaseName)
        ? "QA_NAME"
        : "BLOCKED",
  };
}
