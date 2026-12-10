import * as Crypto from "expo-crypto";
import { DevicePreferences, Session } from "../auth/session";
import { ENV } from "../config/env";
import type { Account } from "../types/contracts";
import { loginErrorWithRetry } from "./loginRetry";
import { fetchWithDnsRecovery } from "./network";

const AUTH_HEADERS = {
  "Content-Type": "application/json",
  "X-Client-Platform": "native",
  "X-Harrington-App-Version": ENV.APP_VERSION,
  "X-Harrington-Build-Number": String(ENV.BUILD_NUMBER),
};

type TokenResponse = {
  ok: true;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

function isTokenResponse(data: Record<string, unknown>): data is TokenResponse {
  return (
    data.ok !== true ||
    typeof data.accessToken !== "string" ||
    data.accessToken.length === 0 ||
    typeof data.refreshToken !== "string" ||
    data.refreshToken.length === 0 ||
    typeof data.expiresIn !== "number" ||
    !Number.isFinite(data.expiresIn) ||
    data.expiresIn <= 0
  ) === false;
}

function requireTokenResponse(data: Record<string, unknown>): TokenResponse {
  if (!isTokenResponse(data)) {
    throw new Error(
      "The server did not return a valid mobile session. Please try again after the service update.",
    );
  }
  return data as TokenResponse;
}

async function responseJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await response.json();
    return data && typeof data === "object" && !Array.isArray(data)
      ? data as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

async function revokePendingRefreshToken() {
  const pending = await Session.getPendingRevocation();
  if (!pending) return;
  try {
    const response = await fetchWithDnsRecovery(`${ENV.BASE_URL}/api/local-login`, {
      method: "DELETE",
      credentials: "omit",
      headers: AUTH_HEADERS,
      body: JSON.stringify({ refreshToken: pending }),
    });
    if (response.ok) await Session.clearPendingRevocation();
  } catch {
    // Keep the pending token in SecureStore until a later networked attempt.
  }
}

export async function login(email: string, password: string) {
  await revokePendingRefreshToken();
  const normalizedEmail = email.trim().toLowerCase();
  const identityKey = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    normalizedEmail,
  );
  const requestLogin = (includeBodyMarker: boolean) => fetchWithDnsRecovery(
    `${ENV.BASE_URL}/api/local-login`,
    {
      method: "POST",
      credentials: "omit",
      headers: { ...AUTH_HEADERS, "X-Harrington-Login-Key": identityKey },
      body: JSON.stringify({
        email: normalizedEmail,
        password,
        ...(includeBodyMarker ? { clientPlatform: "native" } : {}),
      }),
    },
    { retryTransient: true, timeoutMs: 12_000, retryDelaysMs: [0, 1_000, 2_500] },
  );

  let response = await requestLogin(false);
  let data = await responseJson(response);
  // Older servers understand only the header. New servers also accept the
  // body marker, which survives reverse proxies that remove custom headers.
  if (response.ok && !isTokenResponse(data)) {
    response = await requestLogin(true);
    data = await responseJson(response);
  }
  // One final marked request recovers a successful login whose JSON body was
  // truncated by a mobile carrier or reverse proxy. The endpoint is safe to
  // repeat and server-side refresh-token retention is bounded per account.
  if (response.ok && !isTokenResponse(data)) {
    response = await requestLogin(true);
    data = await responseJson(response);
  }
  if (!response.ok) {
    throw new Error(loginErrorWithRetry(response, String((data as Record<string, unknown>).error ?? "Login failed.")));
  }

  const tokens = requireTokenResponse(data);
  const account = (data as Record<string, unknown>).account as Account | undefined;
  if (!account || typeof account.id !== "string" || !account.id) {
    throw new Error("The server did not return a valid account profile. Please try again.");
  }
  await Session.set(
    tokens.accessToken,
    tokens.refreshToken,
    tokens.expiresIn,
  );
  await Session.setAccount(account);
  return account;
}

let refreshPromise: Promise<boolean> | null = null;

async function endExpiredSession(notice: string) {
  try {
    const [{ useAppStore }, tracking] = await Promise.all([
      import("../state/store"),
      import("../tracking/service"),
    ]);
    if (!useAppStore.getState().authenticated) return;
    await Session.setAuthNotice(notice).catch(() => undefined);
    useAppStore.getState().resetAuth(notice);
    await tracking.stopTrackingForLogout().catch(() => undefined);
  } catch {
    // The next app start reaches the same signed-out state from SecureStore.
  }
}

async function rotateRefreshToken(): Promise<boolean> {
  const refreshToken = await Session.getRefresh();
  if (!refreshToken) return false;

  try {
    const response = await fetchWithDnsRecovery(`${ENV.BASE_URL}/api/auth/refresh`, {
      method: "POST",
      credentials: "omit",
      headers: AUTH_HEADERS,
      body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        await Session.clear();
        // Previously only the stored tokens were cleared: the app stayed on the
        // signed-in screens while every request failed with 401, which looked
        // like a broken login. Return the employee to the sign-in screen.
        await endExpiredSession(response.status === 403
          ? "This Harrington account is not active. Contact your administrator."
          : "Your session has ended. Please sign in again.");
      }
      return false;
    }
    const data = await responseJson(response);
    const tokens = requireTokenResponse(data);
    await Session.set(tokens.accessToken, tokens.refreshToken, tokens.expiresIn);
    return true;
  } catch {
    // Network failure is not an authentication failure. Keep the rotating refresh
    // token so the app can recover when connectivity returns.
    return false;
  }
}

export async function refresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = rotateRefreshToken().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function revokeRefreshToken(refreshToken: string, accessToken: string | null) {
  try {
    const response = await fetchWithDnsRecovery(`${ENV.BASE_URL}/api/local-login`, {
      method: "DELETE",
      credentials: "omit",
      headers: {
        ...AUTH_HEADERS,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ refreshToken }),
    });
    if (response.ok) await Session.clearPendingRevocation();
  } catch {
    // The token was stored as pending before local sign-out. A later login will
    // retry revocation when the server or network is available again.
  }
}

async function revokePushDevice(accessToken: string | null) {
  if (!accessToken) return;
  try {
    const deviceId = await DevicePreferences.getDeviceId();
    await fetchWithDnsRecovery(`${ENV.BASE_URL}/api/mobile/push`, {
      method: "POST",
      credentials: "omit",
      headers: { ...AUTH_HEADERS, Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ action: "UNREGISTER", deviceId }),
    });
  } catch {
    // Device ownership is also reconciled atomically on the next registration.
  }
}

export async function logout() {
  const refreshToken = await Session.getRefresh();
  const accessToken = Session.getAccess();

  // Sign-out is local-first: navigation must never be held hostage by an
  // offline/unreachable API. Persist the server revocation intent before
  // deleting the active credentials, then finish it in the background.
  if (refreshToken) await Session.setPendingRevocation(refreshToken);
  const pushRevocation = revokePushDevice(accessToken);
  await Session.clear();
  void pushRevocation;
  if (refreshToken) void revokeRefreshToken(refreshToken, accessToken);
}
