import { Credential, User } from "@/db/models";
import { ensureDatabase } from "@/db/runtime";
import {
  LOCAL_SESSION_COOKIE,
  LOCAL_SESSION_MAX_AGE,
  createLocalSession,
  isLocalRequest,
  readCookie,
  hashLocalPassword,
  verifyLocalPassword,
} from "@/lib/local-auth";
import {
  ACCESS_COOKIE,
  accessCookie,
  clearAuthCookies,
  createAccessToken,
  createRefreshToken,
  refreshCookie,
  revokeRefreshToken,
  verifyAccessToken,
  REFRESH_COOKIE,
} from "@/lib/tokens";
import { bearerToken, requestIp } from "@/lib/request";
import { audit } from "@/lib/audit";
import { config } from "@/lib/env";
import { parseJsonBody } from "@/lib/validation";
import { z } from "zod";
import { errorFields, logger } from "@/lib/logger";
import { isNativeClientPlatform, resolveNativeClientPlatform, selectRefreshCredential } from "@/lib/request-security";

export const runtime = "nodejs";

const MAX_FAILED_LOGINS = 5;
const LOCK_DURATION_MS = 15 * 60_000;
const FAILURE_WINDOW_MS = 30 * 60_000;

const LoginBody = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  password: z.string().min(1, "Password is required.").max(256),
  clientPlatform: z.enum(["native", "android", "ios"]).optional(),
}).strict();

export async function POST(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json({ error: "Password sign-in is unavailable on this environment." }, { status: 404 });
  }
  try {
    await ensureDatabase();
    const body = await parseJsonBody(request, LoginBody);
    const nativeClient = resolveNativeClientPlatform(
      request.headers.get("x-client-platform"),
      body.clientPlatform,
    );
    const email = body.email;
    const password = body.password;
    const credential = await Credential.findOne({ email });
    if (!credential) {
      // Keep the response timing closer to a known account without revealing whether the email exists.
      await hashLocalPassword(password || "invalid-login-attempt");
      return Response.json({ error: "Incorrect email or password." }, { status: 401, headers: { "cache-control": "no-store" } });
    }
    const now = new Date();
    if (credential.lockedUntil && credential.lockedUntil.getTime() > now.getTime()) {
      return Response.json({ error: "Sign-in has been paused after repeated unsuccessful attempts." }, { status: 429, headers: { "cache-control": "no-store", "retry-after": String(Math.max(1, Math.ceil((credential.lockedUntil.getTime() - now.getTime()) / 1000))) } });
    }
    const validPassword = await verifyLocalPassword(password, credential.passwordHash, credential.passwordSalt);
    if (!validPassword) {
      const withinWindow = Boolean(credential.lastFailedLoginAt && now.getTime() - credential.lastFailedLoginAt.getTime() <= FAILURE_WINDOW_MS);
      const failedLoginCount = withinWindow ? Number(credential.failedLoginCount || 0) + 1 : 1;
      credential.failedLoginCount = failedLoginCount;
      credential.lastFailedLoginAt = now;
      credential.lockedUntil = failedLoginCount >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCK_DURATION_MS) : null;
      await credential.save();
      return Response.json({ error: credential.lockedUntil ? "Sign-in has been paused after repeated unsuccessful attempts." : "Incorrect email or password." }, { status: credential.lockedUntil ? 429 : 401, headers: { "cache-control": "no-store", ...(credential.lockedUntil ? { "retry-after": String(Math.ceil(LOCK_DURATION_MS / 1000)) } : {}) } });
    }
    if (credential.failedLoginCount || credential.lockedUntil || credential.lastFailedLoginAt) {
      credential.failedLoginCount = 0;
      credential.lockedUntil = null;
      credential.lastFailedLoginAt = null;
      await credential.save();
    }
    const user = await User.findOne({ id: credential.userId }).lean();
    if (!user) return Response.json({ error: "The account profile is missing." }, { status: 401 });
    if (user.status === "PENDING") {
      return Response.json({ error: "Your account registration is awaiting authorized approval." }, { status: 403 });
    }
    if (user.status !== "ACTIVE") {
      return Response.json({ error: "This Harrington account is inactive." }, { status: 403 });
    }

    const [legacyToken, accessToken, refreshToken] = await Promise.all([
      config.legacySessionCompat && !nativeClient ? createLocalSession(user.email) : Promise.resolve(null),
      createAccessToken({ id: user.id, email: user.email, role: user.roleKey || user.role, sessionVersion: user.sessionVersion ?? 0 }),
      createRefreshToken({ userId: user.id, userAgent: request.headers.get("user-agent") || "", ip: requestIp(request) }),
    ]);
    await audit({ actorUserId: user.id, action: "AUTH_LOGIN", entityType: "USER", entityId: user.id, detail: "Signed in to Harrington CRM.", ip: requestIp(request), userAgent: request.headers.get("user-agent") });

    const headers = new Headers({ "cache-control": "no-store" });
    if (nativeClient) {
      // Native sessions live in encrypted device storage. Expire cookies left
      // by earlier builds so Android never reclassifies token auth as web auth.
      headers.append("set-cookie", `${LOCAL_SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
      for (const value of clearAuthCookies()) headers.append("set-cookie", value);
    } else {
      if (legacyToken) headers.append("set-cookie", `${LOCAL_SESSION_COOKIE}=${encodeURIComponent(legacyToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${LOCAL_SESSION_MAX_AGE}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
      headers.append("set-cookie", accessCookie(accessToken));
      headers.append("set-cookie", refreshCookie(refreshToken));
    }
    return Response.json(
      { ok: true, ...(nativeClient ? { accessToken, refreshToken } : {}), expiresIn: Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 1800), account: { id: user.id, employeeId: user.employeeId, email: user.email, name: user.name, role: user.roleKey || user.role, photoKey: user.photoKey ?? null, phone: user.phone, location: user.location, territory: user.territory, designation: user.designation ?? "", department: user.department ?? "", about: user.about ?? "", bio: user.bio ?? "" } },
      { headers },
    );
  } catch (error) {
    if (error && typeof error === "object" && "status" in error && (error as { status?: number }).status === 400) {
      const validation = error as { message?: string; issues?: unknown };
      return Response.json({ error: validation.message || "Invalid sign-in request.", issues: validation.issues }, { status: 400 });
    }
    logger.error(errorFields(error), "Local login failed");
    return Response.json({ error: "Unable to sign in. Check MySQL and your account credentials." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (!isLocalRequest(request)) return Response.json({ error: "Not found." }, { status: 404 });
  let nativeClient = isNativeClientPlatform(request.headers.get("x-client-platform"));
  let cleanupOk = true;
  let nativeRefreshToken = "";
  try {
    await ensureDatabase();
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = await request.json().catch(() => ({})) as { refreshToken?: string };
      nativeRefreshToken = typeof body.refreshToken === "string" ? body.refreshToken : "";
      nativeClient = nativeClient || Boolean(nativeRefreshToken);
    }
    const accessToken = bearerToken(request) || readCookie(request, ACCESS_COOKIE);
    let claims: Awaited<ReturnType<typeof verifyAccessToken>> = null;
    if (accessToken) {
      try { claims = await verifyAccessToken(accessToken); } catch { claims = null; }
    }
    // Refresh-token revocation must not depend on the access token still being valid.
    await revokeRefreshToken(selectRefreshCredential({
      nativeClient,
      nativeRefreshToken,
      cookieRefreshToken: readCookie(request, REFRESH_COOKIE),
    }));
    if (claims?.sub) await audit({ actorUserId: claims.sub, action: "AUTH_LOGOUT", entityType: "USER", entityId: claims.sub, detail: "Signed out of Harrington CRM.", ip: requestIp(request), userAgent: request.headers.get("user-agent") });
  } catch (error) {
    cleanupOk = false;
    logger.warn(errorFields(error), "Logout cleanup failed");
  }
  const headers = new Headers({ "cache-control": "no-store" });
  headers.append("set-cookie", `${LOCAL_SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  for (const value of clearAuthCookies()) headers.append("set-cookie", value);
  return Response.json(
    { ok: cleanupOk, refreshRevoked: cleanupOk && Boolean(selectRefreshCredential({ nativeClient, nativeRefreshToken, cookieRefreshToken: readCookie(request, REFRESH_COOKIE) })) },
    { headers, status: nativeClient && !cleanupOk ? 503 : 200 },
  );
}
