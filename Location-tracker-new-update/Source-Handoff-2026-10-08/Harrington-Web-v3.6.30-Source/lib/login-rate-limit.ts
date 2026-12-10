import type { Request, Response } from "express";
import { rateLimit } from "express-rate-limit";

export const LOGIN_IDENTITY_HEADER = "x-harrington-login-key";
const LOGIN_KEY_PATTERN = /^[a-f0-9]{64}$/;

export function loginIdentityKey(request: Request): string | null {
  const header = request.headers[LOGIN_IDENTITY_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === "string" && LOGIN_KEY_PATTERN.test(value) ? value : null;
}

export function loginRequestWasSuccessful(_request: Request, response: Response): boolean {
  // Only client-side sign-in failures consume these quotas. Availability
  // failures (5xx) and successful authentication must never lock out a team.
  return response.statusCode < 400 || response.statusCode >= 500;
}

export function createLoginIdentityRateLimiter(options: { windowMs: number; limit: number }) {
  return rateLimit({
    ...options,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    requestWasSuccessful: loginRequestWasSuccessful,
    skip: (request) => request.method.toUpperCase() !== "POST" || !loginIdentityKey(request),
    keyGenerator: (request) => `${request.ip || request.socket.remoteAddress || "unknown"}:${loginIdentityKey(request)}`,
    message: { error: "Sign-in has been paused after repeated unsuccessful attempts." },
  });
}

export function createLoginNetworkRateLimiter(options: { windowMs: number; limit: number }) {
  return rateLimit({
    ...options,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    requestWasSuccessful: loginRequestWasSuccessful,
    skip: (request) => request.method.toUpperCase() !== "POST",
    message: { error: "Sign-in has been paused for this network after repeated unsuccessful attempts." },
  });
}
