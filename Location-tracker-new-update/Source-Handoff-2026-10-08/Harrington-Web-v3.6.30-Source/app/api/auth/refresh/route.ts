import { User } from "@/db/models";
import { ensureDatabase } from "@/db/runtime";
import { readCookie } from "@/lib/local-auth";
import { accessCookie, clearAuthCookies, createAccessToken, refreshCookie, revokeRefreshToken, rotateRefreshToken, REFRESH_COOKIE } from "@/lib/tokens";
import { requestIp } from "@/lib/request";
import { errorFields, logger } from "@/lib/logger";
import { isNativeClientPlatform, selectRefreshCredential } from "@/lib/request-security";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    await ensureDatabase();
    let nativeRefreshToken = "";
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = await request.json().catch(() => ({})) as { refreshToken?: string };
      nativeRefreshToken = typeof body.refreshToken === "string" ? body.refreshToken : "";
    }
    const nativeClient = Boolean(nativeRefreshToken) || isNativeClientPlatform(request.headers.get("x-client-platform"));
    const current = selectRefreshCredential({
      nativeClient,
      nativeRefreshToken,
      cookieRefreshToken: readCookie(request, REFRESH_COOKIE),
    });
    if (!current) return Response.json({ error: "Refresh token required." }, { status: 401 });
    const rotated = await rotateRefreshToken({ token: current, userAgent: request.headers.get("user-agent") || "", ip: requestIp(request) });
    if (!rotated) return Response.json({ error: "Refresh token is invalid or expired." }, { status: 401 });
    const user = await User.findOne({ id: rotated.userId, status: "ACTIVE" }).lean();
    if (!user) {
      await revokeRefreshToken(rotated.refreshToken);
      const headers = new Headers({ "cache-control": "no-store" });
      for (const value of clearAuthCookies()) headers.append("set-cookie", value);
      return Response.json({ error: "Account is unavailable." }, { status: 401, headers });
    }
    const accessToken = await createAccessToken({ id: user.id, email: user.email, role: user.roleKey || user.role, sessionVersion: user.sessionVersion ?? 0 });
    const headers = new Headers({ "cache-control": "no-store" });
    if (nativeClient) {
      // Native clients receive rotated tokens in JSON and must not accumulate
      // browser session cookies in the platform networking cookie jar.
      for (const value of clearAuthCookies()) headers.append("set-cookie", value);
    } else {
      headers.append("set-cookie", accessCookie(accessToken));
      headers.append("set-cookie", refreshCookie(rotated.refreshToken));
    }
    return Response.json({ ok: true, ...(nativeClient ? { accessToken, refreshToken: rotated.refreshToken } : {}), expiresIn: Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 1800) }, { headers });
  } catch (error) {
    logger.error(errorFields(error), "Refresh-token rotation failed");
    return Response.json({ error: "Could not refresh the session." }, { status: 500 });
  }
}
