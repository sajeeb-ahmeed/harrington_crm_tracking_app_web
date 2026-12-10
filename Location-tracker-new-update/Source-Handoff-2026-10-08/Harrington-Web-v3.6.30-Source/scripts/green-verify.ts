import { spawn, type ChildProcess } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { disconnectDatabase } from "@/db/mysql";
import { assertQaDatabase, sanitizedDatabaseSummary } from "./qa-safety";

type Stage = { name: string; status: "PASS" | "FAIL"; startedAt: string; durationMs: number; detail?: string };
const stages: Stage[] = [];
const root = process.cwd();
const npmExecutable = process.platform === "win32" ? "npm.cmd" : "npm";
const port = Number(process.env.QA_PORT || 3127);
const baseUrl = `http://127.0.0.1:${port}`;
let server: ChildProcess | null = null;

async function run(name: string, command: string, args: string[], environment: Partial<NodeJS.ProcessEnv> = {}): Promise<void> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  console.log(`\n=== ${name} ===`);
  const exitCode = await new Promise<number>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...environment },
      stdio: "inherit",
      shell: false,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
  const stage: Stage = { name, status: exitCode === 0 ? "PASS" : "FAIL", startedAt, durationMs: Date.now() - started, detail: `exit ${exitCode}` };
  stages.push(stage);
  if (exitCode !== 0) throw new Error(`${name} failed with exit code ${exitCode}.`);
}

async function verifyDatabase(name: string): Promise<void> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  console.log(`\n=== ${name} ===`);
  try {
    const { verifySystem } = await import("../app/api/system-verification/route");
    const result = await verifySystem();
    console.log(JSON.stringify({ overall: result.overall, database: result.database, counts: result.counts, failedChecks: result.checks.filter((row) => row.status !== "PASS") }, null, 2));
    const status = result.overall === "PASS" ? "PASS" : "FAIL";
    stages.push({ name, status, startedAt, durationMs: Date.now() - started, detail: `overall ${result.overall}` });
    if (result.overall !== "PASS") throw new Error(`${name} returned ${result.overall}.`);
  } finally {
    await disconnectDatabase().catch(() => undefined);
  }
}

async function waitForServer(timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    if (server?.exitCode != null) throw new Error(`CRM server exited before health verification with code ${server.exitCode}.`);
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2_500) });
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`CRM server did not become healthy at ${baseUrl}: ${lastError}`);
}

async function stopServer(): Promise<void> {
  if (!server || server.exitCode != null) return;
  const child = server;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise<void>((resolve) => child.once("exit", () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 8_000)),
  ]);
  if (child.exitCode == null) {
    if (process.platform === "win32" && child.pid) {
      await new Promise<void>((resolve) => {
        const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        killer.once("exit", () => resolve());
        killer.once("error", () => resolve());
      });
    } else child.kill("SIGKILL");
  }
  server = null;
}

async function writeReport(result: "PASS" | "FAIL", failure?: unknown): Promise<void> {
  const summary = {
    suite: "Harrington Sales & Marketing CRM full green verification",
    generatedAt: new Date().toISOString(),
    result,
    runtime: { node: process.version, platform: process.platform, architecture: process.arch },
    target: sanitizedDatabaseSummary(),
    stages,
    failure: failure instanceof Error ? failure.message : failure ? String(failure) : null,
  };
  await writeFile(path.join(root, "GREEN-VERIFICATION-REPORT.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  const markdown = [
    "# Harrington CRM Green Verification Report",
    "",
    `- Result: **${result}**`,
    `- Generated: ${summary.generatedAt}`,
    `- Node: ${summary.runtime.node}`,
    `- Database: ${summary.target.database}`,
    `- Mutation guard: ${summary.target.mutationGuard}`,
    "",
    "| Stage | Result | Duration | Detail |",
    "|---|---:|---:|---|",
    ...stages.map((stage) => `| ${stage.name} | ${stage.status} | ${(stage.durationMs / 1000).toFixed(1)}s | ${stage.detail || ""} |`),
    ...(summary.failure ? ["", `Failure: ${summary.failure}`] : []),
    "",
  ].join("\n");
  await writeFile(path.join(root, "GREEN-VERIFICATION-REPORT.md"), markdown, "utf8");
}

async function main(): Promise<void> {
  assertQaDatabase("Full green verification");
  if (!process.env.QA_EMAIL && !process.env.SEED_SUPERADMIN_EMAIL) throw new Error("QA_EMAIL or SEED_SUPERADMIN_EMAIL is required.");
  if (!process.env.QA_PASSWORD && !process.env.SEED_SUPERADMIN_PASSWORD) throw new Error("QA_PASSWORD or SEED_SUPERADMIN_PASSWORD is required.");
  console.log(JSON.stringify({ suite: "Harrington CRM full green verification", target: sanitizedDatabaseSummary(), baseUrl, node: process.version }));

  await run("Static release audit", process.execPath, ["scripts/static-release-audit.mjs"]);
  await run("TypeScript typecheck", npmExecutable, ["run", "typecheck"]);
  await run("ESLint", npmExecutable, ["run", "lint"]);
  await run("Automated tests", npmExecutable, ["test"], { NODE_ENV: "test" });
  await run("Next.js production build", npmExecutable, ["run", "build"], { NODE_ENV: "production" });
  await run("Production dependency audit", npmExecutable, ["audit", "--omit=dev", "--audit-level=high"]);
  await run("MySQL schema deployment", npmExecutable, ["run", "db:schema"], { NODE_ENV: "test" });
  await run("MySQL connection health", npmExecutable, ["run", "db:health"], { NODE_ENV: "test" });
  await run("QA development seed", npmExecutable, ["run", "db:seed"], { NODE_ENV: "test" });
  await run("Enterprise workflow seed", npmExecutable, ["run", "db:seed-enterprise"], { NODE_ENV: "test" });
  await verifyDatabase("MySQL pre-API verification");

  console.log(`\n=== Start production CRM on ${baseUrl} ===`);
  server = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      QA_BASE_URL: baseUrl,
      ALLOWED_ORIGINS: baseUrl,
      AUTO_SEED: "false",
      STRICT_ORIGIN_CHECK: "true",
      TRUST_PROXY_HOPS: "0",
    },
    stdio: "inherit",
    shell: false,
  });
  await waitForServer();
  stages.push({ name: "Production server health", status: "PASS", startedAt: new Date().toISOString(), durationMs: 0, detail: baseUrl });
  await run("Authenticated API and CRUD smoke suite", process.execPath, ["--import", "tsx", "scripts/api-smoke.ts"], { NODE_ENV: "test", QA_BASE_URL: baseUrl });
  await stopServer();
  await verifyDatabase("MySQL post-API verification");
  await writeReport("PASS");
  console.log("\nFULL GREEN: every configured verification gate passed.");
}

main().catch(async (error) => {
  console.error("\nFULL GREEN VERIFICATION FAILED", error instanceof Error ? error.message : error);
  await stopServer().catch(() => undefined);
  await disconnectDatabase().catch(() => undefined);
  await writeReport("FAIL", error).catch(() => undefined);
  process.exit(1);
});
