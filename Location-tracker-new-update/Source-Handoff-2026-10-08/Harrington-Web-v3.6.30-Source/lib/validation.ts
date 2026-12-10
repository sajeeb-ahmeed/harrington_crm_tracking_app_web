import { z, type ZodType } from "zod";

export class RequestValidationError extends Error {
  readonly status = 400;
  constructor(
    message: string,
    public readonly issues: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = "RequestValidationError";
  }
}

function formattedIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join(".") || "request",
    message: issue.message,
  }));
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    throw new RequestValidationError("Request body must contain valid JSON.");
  }
  const result = schema.safeParse(payload);
  if (!result.success) {
    const issues = formattedIssues(result.error);
    throw new RequestValidationError(issues[0]?.message || "Request validation failed.", issues);
  }
  return result.data;
}

export function parseQuery<T>(url: URL, schema: ZodType<T>): T {
  const payload = Object.fromEntries(url.searchParams.entries());
  const result = schema.safeParse(payload);
  if (!result.success) {
    const issues = formattedIssues(result.error);
    throw new RequestValidationError(issues[0]?.message || "Query validation failed.", issues);
  }
  return result.data;
}

export const trimmedText = (label: string, maximum = 500) => z.string({ error: `${label} is required.` })
  .trim()
  .min(1, `${label} is required.`)
  .max(maximum, `${label} must contain at most ${maximum} characters.`);

export const optionalTrimmedText = (maximum = 500) => z.string()
  .trim()
  .max(maximum, `Value must contain at most ${maximum} characters.`)
  .optional()
  .default("");

export const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format.").refine((value) => {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}, "Date is invalid.");
