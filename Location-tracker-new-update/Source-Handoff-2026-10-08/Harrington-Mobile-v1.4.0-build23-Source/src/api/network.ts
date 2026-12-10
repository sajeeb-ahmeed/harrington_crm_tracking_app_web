const DNS_RETRY_DELAYS_MS = [0, 750, 2_000] as const;
const TRANSIENT_RETRY_DELAYS_MS = [0, 600] as const;
// 6 seconds was shorter than a normal request on 2G/EDGE or congested 3G, so
// slow-network phones timed out on every call while fast phones worked.
const DEFAULT_TIMEOUT_MS = 15_000;
const TRANSIENT_HTTP_STATUSES = new Set([408, 500, 502, 503, 504]);

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function isDnsResolutionFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /unknownhost|unable to resolve host|no address associated with hostname/i.test(message);
}

function isTransientNetworkFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /unknownhost|unable to resolve host|no address associated with hostname|connectexception|connection (?:refused|reset|timed out)|network request failed|failed to fetch|socket|timeout|timed out|aborterror|aborted|request has been cancel[lr]?ed|refused_stream|settings preface not received/i.test(message);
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
  const delays = options.retryDelaysMs ?? (options.retryTransient ? TRANSIENT_RETRY_DELAYS_MS : DNS_RETRY_DELAYS_MS);
  for (const [attempt, delay] of delays.entries()) {
    if (delay) await wait(delay);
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
        continue;
      }
      return response;
    } catch (error) {
      if (init?.signal?.aborted) throw new Error("Request was cancelled.");
      lastError = error;
      const retryable = options.retryTransient
        ? isTransientNetworkFailure(error)
        : isDnsResolutionFailure(error);
      if (!retryable) throw error;
    } finally {
      clearTimeout(timeout);
      init?.signal?.removeEventListener("abort", cancel);
    }
  }
  throw lastError;
}
