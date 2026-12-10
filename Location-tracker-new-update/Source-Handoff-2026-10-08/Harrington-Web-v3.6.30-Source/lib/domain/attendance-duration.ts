import { businessDateInZone, businessDayEnd, DEFAULT_BUSINESS_TIME_ZONE } from "@/lib/domain/business-time-core";

export type AttendanceDurationSource = {
  status?: string | null;
  checkInTime?: string | Date | null;
  checkOutTime?: string | Date | null;
  workingDurationMinutes?: number | null;
};

export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

function timestamp(value?: string | Date | null): number | null {
  if (!value) return null;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
}

export function attendanceDurationMinutes(
  session: AttendanceDurationSource,
  nowMs = Date.now(),
): number {
  const start = timestamp(session.checkInTime);
  const checkout = timestamp(session.checkOutTime);
  const isOpen = String(session.status || "").toUpperCase() === "OPEN";
  const end = checkout ?? (isOpen ? nowMs : null);

  if (start !== null && end !== null) {
    return Math.max(0, Math.floor((end - start) / 60_000));
  }

  return Math.max(0, Math.floor(Number(session.workingDurationMinutes) || 0));
}

export function attendanceBusinessDate(value: string | Date | number, timeZone = DEFAULT_BUSINESS_TIME_ZONE): string {
  return businessDateInZone(value, timeZone);
}

export function attendanceDayEnd(value: string | Date | number, timeZone = DEFAULT_BUSINESS_TIME_ZONE): Date {
  return businessDayEnd(value, timeZone);
}

// Backward-compatible names used by older tests and call sites.
export function dhakaBusinessDate(value: string | Date | number): string {
  return attendanceBusinessDate(value, DEFAULT_BUSINESS_TIME_ZONE);
}

export function dhakaDayEndUtc(value: string | Date | number): Date {
  return attendanceDayEnd(value, DEFAULT_BUSINESS_TIME_ZONE);
}

export function attendanceDurationWithinRange(
  session: AttendanceDurationSource,
  rangeStart: Date,
  rangeEnd: Date,
  nowMs = Date.now(),
): number {
  const checkIn = timestamp(session.checkInTime);
  const checkOut = timestamp(session.checkOutTime);
  const isOpen = String(session.status || "").toUpperCase() === "OPEN";
  const effectiveEnd = checkOut ?? (isOpen ? nowMs : null);
  if (checkIn === null || effectiveEnd === null) return 0;
  const start = Math.max(checkIn, rangeStart.getTime());
  const end = Math.min(effectiveEnd, rangeEnd.getTime());
  return Math.max(0, Math.floor((end - start) / 60_000));
}

export function formatDurationMinutes(minutes: number): string {
  const safeMinutes = Math.max(0, Math.floor(Number(minutes) || 0));
  const hours = Math.floor(safeMinutes / 60);
  const remainder = safeMinutes % 60;
  return hours ? `${hours}h ${remainder}m` : `${remainder}m`;
}

export function formatAttendanceDuration(
  session: AttendanceDurationSource,
  nowMs = Date.now(),
): string {
  return formatDurationMinutes(attendanceDurationMinutes(session, nowMs));
}
