export const DEFAULT_BUSINESS_TIME_ZONE = "Asia/Dhaka";

export function validTimeZone(value: unknown): string {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) return DEFAULT_BUSINESS_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_BUSINESS_TIME_ZONE;
  }
}

function partsAt(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value])) as Record<string, string>;
}

export function businessDateInZone(value: string | Date | number = new Date(), timeZone = DEFAULT_BUSINESS_TIME_ZONE): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("A valid timestamp is required.");
  const parts = partsAt(date, validTimeZone(timeZone));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function offsetAt(instant: Date, timeZone: string): number {
  const parts = partsAt(instant, timeZone);
  const renderedUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return renderedUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

export function dateTimeInZone(date: string, clock: string, timeZone = DEFAULT_BUSINESS_TIME_ZONE, milliseconds = 0): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Business date must use YYYY-MM-DD format.");
  if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(clock)) throw new Error("Business time must use HH:mm:ss format.");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute, second] = clock.split(":").map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, milliseconds);
  let candidate = localAsUtc;
  const zone = validTimeZone(timeZone);
  for (let pass = 0; pass < 3; pass += 1) {
    const next = localAsUtc - offsetAt(new Date(candidate), zone);
    if (next === candidate) break;
    candidate = next;
  }
  return new Date(candidate);
}

export function businessBoundary(date: string, end: boolean, timeZone = DEFAULT_BUSINESS_TIME_ZONE): Date {
  return dateTimeInZone(date, end ? "23:59:59" : "00:00:00", timeZone, end ? 999 : 0);
}

export function businessDayEnd(value: string | Date | number, timeZone = DEFAULT_BUSINESS_TIME_ZONE): Date {
  return businessBoundary(businessDateInZone(value, timeZone), true, timeZone);
}

function offsetLabel(value: Date, timeZone: string): string {
  const offsetMinutes = Math.round(offsetAt(value, validTimeZone(timeZone)) / 60_000);
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, "0");
  const minutes = String(absolute % 60).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}

export function hourLabelInZone(value: string | Date | number, timeZone = DEFAULT_BUSINESS_TIME_ZONE): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("A valid timestamp is required.");
  const zone = validTimeZone(timeZone);
  const parts = partsAt(date, zone);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:00:00${offsetLabel(date, zone)}`;
}

export function floorHourInZone(value: string | Date | number, timeZone = DEFAULT_BUSINESS_TIME_ZONE): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("A valid timestamp is required.");
  const zone = validTimeZone(timeZone);
  const parts = partsAt(date, zone);
  return dateTimeInZone(`${parts.year}-${parts.month}-${parts.day}`, `${parts.hour}:00:00`, zone);
}
