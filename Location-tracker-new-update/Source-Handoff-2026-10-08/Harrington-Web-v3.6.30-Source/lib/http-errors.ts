export type PublicErrorResult = {
  status: number;
  body: {
    error: string;
    requestId?: string | number | null;
    issues?: unknown;
  };
};

/**
 * Converts an unknown application/middleware error into a stable public HTTP
 * response. Server errors are always sanitized in production; known 4xx
 * errors may retain their actionable message and validation issues.
 */
export function publicErrorResult(
  error: unknown,
  options: { requestId?: string | number | null; production?: boolean; fallback?: string } = {},
): PublicErrorResult {
  const value = error && typeof error === "object"
    ? error as { status?: unknown; message?: unknown; issues?: unknown }
    : {};
  const candidate = typeof value.status === "number" && Number.isInteger(value.status) ? value.status : 500;
  const status = candidate >= 400 && candidate <= 599 ? candidate : 500;
  const fallback = options.fallback || "The request could not be completed.";
  const message = status >= 500 && options.production !== false
    ? fallback
    : typeof value.message === "string" && value.message.trim()
      ? value.message.trim()
      : fallback;
  return {
    status,
    body: {
      error: message,
      ...(options.requestId !== undefined ? { requestId: options.requestId } : {}),
      ...(status < 500 && value.issues !== undefined ? { issues: value.issues } : {}),
    },
  };
}
