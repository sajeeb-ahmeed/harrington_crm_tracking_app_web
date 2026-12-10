import type { NextFunction, Request, Response } from "express";
import { verifyAccessToken } from "./tokens";

// The API limiter used to be keyed only by client IP. Every employee on the
// office Wi-Fi (one public IP) and many on the same mobile carrier (carrier-grade
// NAT) therefore shared a single 300-requests-per-minute budget. A checked-in
// phone sends 15-20 requests a minute, so with roughly 15+ people on one network
// everyone started receiving 429 responses: check-in, location upload and token
// refresh failed "on some networks but not others". Authenticated requests are
// now limited per employee; only anonymous traffic is limited per IP.

const SUBJECT = Symbol("harringtonRateLimitSubject");
type SubjectRequest = Request & { [SUBJECT]?: string | null };

function bearerToken(request: Request): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function clientAddress(request: Request): string {
  return request.ip || request.socket.remoteAddress || "unknown";
}

/** Resolves the verified employee behind a Bearer token once per request. */
export function resolveRateLimitSubject() {
  return (request: Request, _response: Response, nextMiddleware: NextFunction) => {
    const token = bearerToken(request);
    if (!token || !request.path.startsWith("/api/")) {
      (request as SubjectRequest)[SUBJECT] = null;
      nextMiddleware();
      return;
    }
    verifyAccessToken(token)
      .then((claims) => {
        (request as SubjectRequest)[SUBJECT] = claims?.sub ?? null;
      })
      .catch(() => {
        (request as SubjectRequest)[SUBJECT] = null;
      })
      .finally(() => nextMiddleware());
  };
}

export function rateLimitSubject(request: Request): string | null {
  return (request as SubjectRequest)[SUBJECT] ?? null;
}

/** One bucket per verified employee, otherwise one bucket per client IP. */
export function employeeOrAddressKey(request: Request): string {
  const subject = rateLimitSubject(request);
  return subject ? `user:${subject}` : `ip:${clientAddress(request)}`;
}
