import { AppState } from "react-native";

const DNS_RETRY_DELAYS_MS = [0, 750, 2_000] as const;
const TRANSIENT_RETRY_DELAYS_MS = [0, 600] as const;
// 6 seconds was shorter than a normal request on 2G/EDGE or congested 3G, so
// slow-network phones timed out on every call while fast phones worked.
const DEFAULT_TIMEOUT_MS = 15_000;
const TRANSIENT_HTTP_STATUSES = new Set([408, 500, 502, 503, 504]);

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Android stops JavaScript timers while the app is in the background, so a
 * pause between two attempts would last until someone opens the app. A short
 * loss of signal then blocked every later upload for hours. In the background
 * the request fails at once instead: tracking tries again by itself with the
 * next position, a few seconds later.
 */
function canPause() {
  return AppState.currentState === "active";
}

function isDnsResolutionFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /unknownhost|unable to resolve host|no address associated with hostname/i.test(message);
}

// Every way a phone reports "the connection failed": React Native, the new
// expo/fetch (OkHttp messages such as "fetch failed: java.io.IOException:
// unexpected end of stream"), and Java socket errors seen when switching
// between mobile data, Wi-Fi and hotspots. Missing patterns here meant the
// request was not retried and the raw text was shown to the employee.
export const NETWORK_FAILURE_PATTERN = /unknownhost|unable to resolve host|no address associated with hostname|connectexception|connection (?:refused|reset|timed out|closed|abort)|network request failed|failed to fetch|fetch failed|network ?error|java\.(?:io|net)|ioexception|socketexception|sockettimeout|sslexception|unexpected end of stream|end of stream|eof|broken pipe|socket(?: is)? closed|software caused connection abort|stream was reset|protocolexception|refused_stream|settings preface not received|socket|timeout|timed out|aborterror|aborted|request has been cancel[lr]?ed|econn|enetunreach|ehostunreach|etimedout/i;

export function isNetworkFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return NETWORK_FAILURE_PATTERN.test(message);
}

function isTransientNetworkFailure(error: unknown) {
  return isNetworkFailure(error);
}

type RecoveryOptions = {
  retryTransient?: boolean;
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
};

export async function fetchWithDnsRecovery(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: RecoveryOptions = {},
): Promise<Response> {
  let lastError: unknown;
  let lastResponse: Response | null = null;
  const delays = options.retryDelaysMs ?? (options.retryTransient ? TRANSIENT_RETRY_DELAYS_MS : DNS_RETRY_DELAYS_MS);
  for (const [attempt, delay] of delays.entries()) {
    if (delay) {
      if (attempt > 0 && !canPause()) break;
      await wait(delay);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const cancel = () => controller.abort();
    init?.signal?.addEventListener("abort", cancel, { once: true });
    try {
      if (init?.signal?.aborted) throw new Error("Request was cancelled.");
      const response = await fetch(input, { ...init, signal: controller.signal });
      // A carrier gateway or reverse proxy can be reachable while the upstream
      // application is briefly unavailable. Treat those responses exactly like
      // a transient socket failure when the caller explicitly declares that
      // the operation is safe to retry (attendance mutations carry an
      // idempotency key).
      if (
        options.retryTransient
        && TRANSIENT_HTTP_STATUSES.has(response.status)
        && attempt < delays.length - 1
      ) {
        lastResponse = response;
        continue;
      }
      return response;
    } catch (error) {
      if (init?.signal?.aborted) throw new Error("Request was cancelled.");
      lastError = error;
      lastResponse = null;
      const retryable = options.retryTransient
        ? isTransientNetworkFailure(error)
        : isDnsResolutionFailure(error);
      if (!retryable) throw error;
    } finally {
      clearTimeout(timeout);
      init?.signal?.removeEventListener("abort", cancel);
    }
  }
  if (lastResponse) return lastResponse;
  throw lastError;
}
