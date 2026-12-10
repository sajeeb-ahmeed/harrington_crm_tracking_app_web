import { errorFields, logger } from "@/lib/logger";

export function requestIp(request: Request): string {
  const value = request.headers.get("x-harrington-client-ip")?.trim() || "unknown";
  return value.replace(/[^0-9a-fA-F:.,-]/g, "").slice(0, 100) || "unknown";
}

export function bearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export function jsonError(error: unknown, fallback = "The request could not be completed."): Response {
  const value = error as { status?: number; message?: string; code?: number | string; errno?: number };
  const duplicate = value.code === 11000 || value.code === 1062 || value.code === "ER_DUP_ENTRY" || value.errno === 1062;
  // Lock wait timeout / deadlock that survived the transaction retries: the
  // server is momentarily busy. 503 tells the app to retry (same idempotency
  // key), instead of a generic failure.
  const busy = value.errno === 1205 || value.errno === 1213;
  const status = typeof value.status === "number" ? value.status : duplicate ? 409 : busy ? 503 : 500;
  const message = duplicate
    ? "A record with the same unique identity already exists."
    : busy
      ? "The server is busy. Please try again in a moment."
    : status >= 500 && process.env.NODE_ENV === "production"
      ? fallback
      : value.message || fallback;
  if (status >= 500) logger.error(errorFields(error), "Request failed");
  return Response.json({ error: message }, { status });
}

export function parsePositiveInt(value: string | null, fallback: number, maximum = 100): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(maximum, Math.floor(parsed));
}


export type PaginationRequest = {
  enabled: boolean;
  page: number;
  limit: number;
  skip: number;
};

export function paginationRequest(url: URL, defaultLimit = 20, maximum = 100): PaginationRequest {
  const enabled = true;
  const page = parsePositiveInt(url.searchParams.get("page"), 1, 1_000_000);
  const limit = parsePositiveInt(url.searchParams.get("limit"), defaultLimit, maximum);
  return { enabled, page, limit, skip: (page - 1) * limit };
}

export function clampPagination(input: PaginationRequest, total: number): PaginationRequest {
  const totalPages = Math.ceil(Math.max(0, total) / input.limit);
  const page = totalPages > 0 ? Math.min(input.page, totalPages) : 1;
  return { ...input, page, skip: (page - 1) * input.limit };
}

export function boundedPage(page: number, total: number, limit: number): number {
  const totalPages = Math.ceil(Math.max(0, total) / Math.max(1, limit));
  return totalPages > 0 ? Math.min(Math.max(1, page), totalPages) : 1;
}

export function paginationMeta(input: PaginationRequest, total: number) {
  const effectiveLimit = input.limit;
  const totalPages = Math.ceil(Math.max(0, total) / effectiveLimit);
  return {
    page: totalPages > 0 ? Math.min(input.page, totalPages) : 1,
    limit: effectiveLimit,
    total,
    totalPages,
  };
}

export function sortDirection(value: string | null): 1 | -1 {
  return String(value || "desc").toLowerCase() === "asc" ? 1 : -1;
}
