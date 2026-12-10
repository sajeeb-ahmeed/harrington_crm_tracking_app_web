import { AccessError } from "@/lib/auth";
import { RequestValidationError } from "@/lib/validation";
import { errorFields, logger } from "@/lib/logger";

export function apiError(error: unknown) {
  if (error instanceof AccessError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof RequestValidationError) {
    return Response.json({ error: error.message, issues: error.issues }, { status: error.status });
  }
  if (error && typeof error === "object" && "status" in error && "message" in error) {
    const status = Number((error as { status?: unknown }).status);
    const message = (error as { message?: unknown }).message;
    if (Number.isInteger(status) && status >= 400 && status < 500 && typeof message === "string" && message.trim()) {
      return Response.json({ error: message.trim() }, { status });
    }
  }
  logger.error(errorFields(error), "API request failed");
  return Response.json({ error: process.env.NODE_ENV === "production" ? "The request could not be completed." : error instanceof Error ? error.message : "Unexpected error" }, { status: 500 });
}

export function requiredText(value: unknown, label: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new AccessError(`${label} is required.`, 400);
  return text;
}
