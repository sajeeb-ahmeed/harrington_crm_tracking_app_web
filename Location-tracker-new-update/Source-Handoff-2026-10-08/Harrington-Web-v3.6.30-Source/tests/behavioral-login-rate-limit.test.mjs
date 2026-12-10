import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import {
  LOGIN_IDENTITY_HEADER,
  createLoginIdentityRateLimiter,
  createLoginNetworkRateLimiter,
} from "../lib/login-rate-limit.ts";
import { loginErrorWithRetry } from "../app/crm/utils/login-identity.ts";

async function withLoginServer({ identityLimit = 2, networkLimit = 20 } = {}, run) {
  const app = express();
  app.use("/api/local-login", createLoginIdentityRateLimiter({ windowMs: 60_000, limit: identityLimit }));
  app.use("/api/local-login", createLoginNetworkRateLimiter({ windowMs: 60_000, limit: networkLimit }));
  app.all("/api/local-login", (request, response) => {
    response.status(Number(request.headers["x-test-status"] || 200)).json({ ok: true });
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(`http://127.0.0.1:${address.port}/api/local-login`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

const failedPost = (url, key) => fetch(url, {
  method: "POST",
  headers: { [LOGIN_IDENTITY_HEADER]: key, "x-test-status": "401" },
});

test("failed sign-ins are isolated by anonymous account key on a shared IP", async () => {
  await withLoginServer({}, async (url) => {
    const accountA = "a".repeat(64);
    const accountB = "b".repeat(64);
    assert.equal((await failedPost(url, accountA)).status, 401);
    assert.equal((await failedPost(url, accountA)).status, 401);
    assert.equal((await failedPost(url, accountA)).status, 429);
    assert.equal((await failedPost(url, accountB)).status, 401);
  });
});

test("successful sign-ins and non-POST requests do not consume login failure quota", async () => {
  await withLoginServer({}, async (url) => {
    const account = "c".repeat(64);
    for (let index = 0; index < 5; index += 1) {
      assert.equal((await fetch(url, { method: "POST", headers: { [LOGIN_IDENTITY_HEADER]: account } })).status, 200);
    }
    assert.equal((await fetch(url, { method: "DELETE", headers: { [LOGIN_IDENTITY_HEADER]: account } })).status, 200);
    assert.equal((await failedPost(url, account)).status, 401);
  });
});

test("a broad network ceiling still protects clients without an identity key", async () => {
  await withLoginServer({ identityLimit: 2, networkLimit: 2 }, async (url) => {
    assert.equal((await failedPost(url, "invalid")).status, 401);
    assert.equal((await failedPost(url, "invalid")).status, 401);
    const limited = await failedPost(url, "invalid");
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
  });
});

test("429 responses tell the employee exactly how long to wait", () => {
  const response = new Response(null, { status: 429, headers: { "retry-after": "845" } });
  assert.equal(
    loginErrorWithRetry(response, "Sign-in has been paused after repeated unsuccessful attempts."),
    "Sign-in has been paused after repeated unsuccessful attempts. Try again in 14 minutes 5 seconds.",
  );
});
