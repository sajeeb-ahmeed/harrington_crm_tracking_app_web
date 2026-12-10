import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { RefreshToken } from "@/db/models";
import { config } from "@/lib/env";
import { withTransaction } from "@/db/mysql";

export const ACCESS_COOKIE = "harrington_access";
export const REFRESH_COOKIE = "harrington_refresh";

const secret = () => new TextEncoder().encode(config.sessionSecret);

export type AccessClaims = {
  sub: string;
  email: string;
  role: string;
  tokenType: "access";
  issuedAt: number;
  sessionVersion: number;
};

export async function createAccessToken(user: { id: string; email: string; role: string; sessionVersion?: number }): Promise<string> {
  return new SignJWT({ email: user.email.toLowerCase(), role: user.role, tokenType: "access", sessionVersion: user.sessionVersion ?? 0 })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(user.id)
    .setIssuer("harrington-crm")
    .setAudience("harrington-clients")
    .setIssuedAt()
    .setExpirationTime(`${config.accessTokenTtlSeconds}s`)
    .setJti(randomUUID())
    .sign(secret());
}

export async function verifyAccessToken(token: string | null): Promise<AccessClaims | null> {
  if (!token) return null;
  try {
    const result = await jwtVerify(token, secret(), { algorithms: ["HS256"], issuer: "harrington-crm", audience: "harrington-clients" });
    if (result.payload.tokenType !== "access" || !result.payload.sub || typeof result.payload.email !== "string" || typeof result.payload.iat !== "number") return null;
    return {
      sub: result.payload.sub,
      email: result.payload.email,
      role: typeof result.payload.role === "string" ? result.payload.role : "SALES_USER",
      tokenType: "access",
      issuedAt: result.payload.iat,
      sessionVersion: typeof result.payload.sessionVersion === "number" ? result.payload.sessionVersion : 0,
    };
  } catch {
    return null;
  }
}

export async function createRefreshToken(input: { userId: string; userAgent?: string; ip?: string }): Promise<string> {
  const token = randomBytes(48).toString("base64url");
  await RefreshToken.create({
    id: randomUUID(),
    userId: input.userId,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000),
    revokedAt: null,
    replacedBy: null,
    userAgent: (input.userAgent || "").slice(0, 500),
    ip: (input.ip || "").slice(0, 100),
    createdAt: new Date(),
  });
  await pruneRefreshTokens(input.userId);
  return token;
}

// A mobile network can drop the response of a successful rotation. The phone
// then still holds the previous token, and the old reuse detection revoked every
// session of the employee on the next attempt, signing them out at random. When
// the presented token's direct replacement has never been used, the request is a
// lost response rather than theft: the unused replacement is retired and a new
// token is issued. A replacement that was already used still triggers full
// revocation, so stolen-token detection is preserved.
const LOST_ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;

type RotationSession = Parameters<Parameters<typeof withTransaction>[0]>[0];

async function issueRotatedToken(
  session: RotationSession,
  previous: { id: string; userId: string; userAgent?: string; ip?: string },
  input: { userAgent?: string; ip?: string },
  now: Date,
) {
  const nextToken = randomBytes(48).toString("base64url");
  const nextId = randomUUID();
  await RefreshToken.create([{
    id: nextId,
    userId: previous.userId,
    tokenHash: hashToken(nextToken),
    expiresAt: new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000),
    revokedAt: null,
    replacedBy: null,
    userAgent: (input.userAgent || previous.userAgent || "").slice(0, 500),
    ip: (input.ip || previous.ip || "").slice(0, 100),
    createdAt: now,
  }], { session });
  await RefreshToken.updateOne({ id: previous.id }, { $set: { replacedBy: nextId } }, { session });
  return { userId: previous.userId, refreshToken: nextToken };
}

const CONCURRENT_REFRESH_GRACE_MS = 60_000;

async function issueSiblingToken(
  session: RotationSession,
  previous: { userId: string; userAgent?: string; ip?: string },
  input: { userAgent?: string; ip?: string },
  now: Date,
) {
  const nextToken = randomBytes(48).toString("base64url");
  await RefreshToken.create([{
    id: randomUUID(),
    userId: previous.userId,
    tokenHash: hashToken(nextToken),
    expiresAt: new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000),
    revokedAt: null,
    replacedBy: null,
    userAgent: (input.userAgent || previous.userAgent || "").slice(0, 500),
    ip: (input.ip || previous.ip || "").slice(0, 100),
    createdAt: now,
  }], { session });
  return { userId: previous.userId, refreshToken: nextToken };
}

export async function rotateRefreshToken(input: { token: string; userAgent?: string; ip?: string }): Promise<{ userId: string; refreshToken: string } | null> {
  const tokenHash = hashToken(input.token);
  const now = new Date();
  const rotated = await withTransaction(async (session) => {
    const record = await RefreshToken.findOneAndUpdate(
      { tokenHash, revokedAt: null, expiresAt: { $gt: now } },
      { $set: { revokedAt: now } },
      { new: false, session },
    );
    if (record) return issueRotatedToken(session, record, input, now);

    const reused = await RefreshToken.findOne({ tokenHash }).session(session).lean();
    if (!reused?.revokedAt) return null;
    // The phone often refreshes from two or three places at the same moment
    // (app resume, timer, a request that got 401). The later requests used to
    // retire the token the first one had just issued, so whichever response
    // the phone kept could be dead and the next refresh revoked every token:
    // the employee was signed out. A reuse within seconds of the rotation is a
    // concurrent refresh, not theft: give it its own token and leave the
    // sibling valid (pruneRefreshTokens caps active tokens per user).
    if (
      reused.replacedBy
      && new Date(reused.expiresAt).getTime() > now.getTime()
      && now.getTime() - new Date(reused.revokedAt).getTime() <= CONCURRENT_REFRESH_GRACE_MS
    ) {
      return issueSiblingToken(session, reused, input, now);
    }
    const replacement = reused.replacedBy
      ? await RefreshToken.findOne({ id: reused.replacedBy }).session(session).lean()
      : null;
    const lostResponse = Boolean(
      replacement
      && !replacement.revokedAt
      && new Date(replacement.expiresAt).getTime() > now.getTime()
      && now.getTime() - new Date(reused.revokedAt).getTime() <= LOST_ROTATION_GRACE_MS,
    );
    if (lostResponse && replacement) {
      const retired = await RefreshToken.findOneAndUpdate(
        { id: replacement.id, revokedAt: null },
        { $set: { revokedAt: now } },
        { new: false, session },
      );
      if (retired) return issueRotatedToken(session, retired, input, now);
    }
    await RefreshToken.updateMany({ userId: reused.userId, revokedAt: null }, { $set: { revokedAt: now } }, { session });
    return null;
  });
  if (rotated) await pruneRefreshTokens(rotated.userId, now);
  return rotated;
}

export async function revokeRefreshToken(token: string | null): Promise<void> {
  if (!token) return;
  await RefreshToken.updateOne({ tokenHash: hashToken(token), revokedAt: null }, { $set: { revokedAt: new Date() } });
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function pruneRefreshTokens(userId: string, now = new Date()): Promise<void> {
  await RefreshToken.deleteMany({ userId, expiresAt: { $lte: now } });
  const tokens = await RefreshToken.find({ userId }).sort({ createdAt: -1 }).lean();
  const active = tokens.filter((token) => !token.revokedAt);
  for (const token of active.slice(5)) {
    await RefreshToken.updateOne({ id: token.id, revokedAt: null }, { $set: { revokedAt: now } });
  }
  const refreshed = await RefreshToken.find({ userId }).sort({ createdAt: -1 }).lean();
  for (const token of refreshed.slice(10)) await RefreshToken.deleteOne({ id: token.id });
}

export function accessCookie(token: string): string {
  return cookie(ACCESS_COOKIE, token, config.accessTokenTtlSeconds);
}

export function refreshCookie(token: string): string {
  return cookie(REFRESH_COOKIE, token, config.refreshTokenTtlDays * 24 * 60 * 60);
}

export function clearAuthCookies(): string[] {
  return [cookie(ACCESS_COOKIE, "", 0), cookie(REFRESH_COOKIE, "", 0)];
}

function cookie(name: string, value: string, maxAge: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}${secure}`;
}
