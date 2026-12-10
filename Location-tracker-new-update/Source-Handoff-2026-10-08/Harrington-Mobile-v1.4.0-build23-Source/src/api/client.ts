import { Session } from "../auth/session";
import { ENV } from "../config/env";
import { refresh } from "./auth";
import { fetchWithDnsRecovery } from "./network";
import { observeServerDate } from "./clock";
import { recordPerformance } from "../telemetry/performance";

export type ApiNetworkOptions = {
  retryTransient?: boolean;
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: unknown,
  ) {
    super(message);
  }
}

export function userFacingError(error: unknown, fallback: string, context?: "sign-in" | "check-in"): string {
  if (error instanceof ApiError && error.message.trim()) return error.message;
  const message = error instanceof Error ? error.message.trim() : "";
  if (!message) return fallback;
  if (/sslhandshake|trust anchor|certificate/i.test(message)) {
    return "Harrington could not connect securely. Check your connection and try again.";
  }
  if (/unsupported formdatapart|network request failed|failed to fetch|connectexception|connection refused|connection reset|timed out|timeout|unknownhost|unable to resolve host|request has been cancel[lr]?ed|refused_stream|settings preface not received/i.test(message)) {
    if (context === "sign-in") return "Unable to reach Harrington to sign in. Check mobile data or Wi-Fi, then try again. Your account has not been signed in.";
    if (context === "check-in") return "Check-in needs an internet connection. Turn on mobile data or Wi-Fi, then tap Check in again.";
    return "No internet connection right now. Your work is saved on this phone and will sync automatically when the connection returns.";
  }
  return message;
}

export async function api(
  path: string,
  init: RequestInit = {},
  retry = true,
  networkOptions: ApiNetworkOptions = {},
): Promise<Response> {
  const startedAt = globalThis.performance?.now?.() ?? Date.now();
  if (!Session.isFresh()) await refresh();

  const headers = new Headers(init.headers);
  headers.set("X-Client-Platform", "native");
  headers.set("X-Harrington-App-Version", ENV.APP_VERSION);
  headers.set("X-Harrington-Build-Number", String(ENV.BUILD_NUMBER));
  if (init.body && !headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const access = Session.getAccess();
  if (access) headers.set("Authorization", `Bearer ${access}`);

  const method = String(init.method || "GET").toUpperCase();
  const retryTransient = method === "GET" || method === "HEAD";
  let response: Response;
  try {
    response = await fetchWithDnsRecovery(
      `${ENV.BASE_URL}${path}`,
      { ...init, credentials: "omit", headers },
      { retryTransient: networkOptions.retryTransient ?? retryTransient, timeoutMs: networkOptions.timeoutMs, retryDelaysMs: networkOptions.retryDelaysMs },
    );
  } catch (error) {
    if (path !== "/api/performance-events") recordPerformance({ kind: "MOBILE_API", name: `${method} ${path.split("?")[0]}`, durationMs: (globalThis.performance?.now?.() ?? Date.now()) - startedAt, success: false, detail: error instanceof Error ? error.message : "Network request failed." });
    throw error;
  }
  observeServerDate(response.headers.get("date"));
  if (path !== "/api/performance-events") recordPerformance({ kind: "MOBILE_API", name: `${method} ${path.split("?")[0]}`, durationMs: (globalThis.performance?.now?.() ?? Date.now()) - startedAt, statusCode: response.status, success: response.ok });
  if (response.status === 401 && retry && (await refresh())) {
    return api(path, init, false, networkOptions);
  }
  return response;
}

export async function apiJson<T>(
  path: string,
  init: RequestInit = {},
  networkOptions: ApiNetworkOptions = {},
): Promise<T> {
  let response = await api(path, init, true, networkOptions);
  let data: unknown = null;
  let parsed = false;
  try {
    data = await response.json();
    parsed = true;
  } catch {
    // A successful but empty/truncated proxy response is ambiguous for an
    // idempotent mutation. Retry once with the same request body/key, then let
    // the caller reconcile against authoritative server state.
  }
  if (response.ok && (!parsed || data === null) && networkOptions.retryTransient) {
    await new Promise<void>((resolve) => setTimeout(resolve, 750));
    response = await api(path, init, true, networkOptions);
    data = null;
    parsed = false;
    try {
      data = await response.json();
      parsed = true;
    } catch {
      // Preserve the final HTTP status in the error below.
    }
  }
  if (!response.ok) {
    const message =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${response.status}).`;
    throw new ApiError(message, response.status, data);
  }
  if (!parsed || data === null) {
    throw new ApiError(
      "Harrington received an incomplete server response. Your request will be checked safely before retrying.",
      502,
      null,
    );
  }
  return data as T;
}
