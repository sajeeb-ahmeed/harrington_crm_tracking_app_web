/**
 * Safe display helpers for legacy or partially migrated database records.
 * These functions never throw when a value is null, undefined, or malformed.
 */
export function displayText(value: unknown, fallback = "—"): string {
  if (typeof value === "string") {
    const normalized = value.trim();
    if (normalized) return normalized;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

export function displayName(value: unknown, fallback?: unknown): string {
  const primary = displayText(value, "");
  if (primary) return primary;
  const secondary = displayText(fallback, "");
  return secondary || "Unnamed team member";
}

export function initials(value: unknown, fallback?: unknown): string {
  const name = displayName(value, fallback);
  const result = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  return result || "U";
}

export function stableRecordKey(prefix: string, ...parts: unknown[]): string {
  const usable = parts
    .map((part) => displayText(part, ""))
    .filter(Boolean)
    .join(":");
  return `${prefix}:${usable || "unknown"}`;
}

export function documentIdText(value: unknown): string {
  const direct = displayText(value, "");
  if (direct) return direct;
  if (value && typeof value === "object" && "toString" in value && typeof value.toString === "function") {
    const converted = value.toString().trim();
    if (converted && converted !== "[object Object]") return converted;
  }
  return "";
}
