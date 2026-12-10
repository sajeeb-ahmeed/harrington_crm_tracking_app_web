import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

export const logger = pino({
  level: process.env.LOG_LEVEL?.trim() || (isProduction ? "info" : "debug"),
  base: {
    service: "harrington-sales-marketing-crm",
    environment: process.env.NODE_ENV || "development",
  },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "request.headers.authorization",
      "request.headers.cookie",
      "res.headers[\"set-cookie\"]",
      "response.headers[\"set-cookie\"]",
      "password",
      "passwordHash",
      "passwordSalt",
      "refreshToken",
      "accessToken",
      "token",
      "*.password",
      "*.passwordHash",
      "*.passwordSalt",
      "*.refreshToken",
      "*.accessToken",
      "*.token",
    ],
    censor: "[REDACTED]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function errorFields(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      err: {
        name: error.name,
        message: error.message,
        stack: isProduction ? undefined : error.stack,
        cause: error.cause instanceof Error
          ? { name: error.cause.name, message: error.cause.message }
          : error.cause === undefined
            ? undefined
            : String(error.cause),
      },
    };
  }
  return { err: { message: String(error) } };
}
