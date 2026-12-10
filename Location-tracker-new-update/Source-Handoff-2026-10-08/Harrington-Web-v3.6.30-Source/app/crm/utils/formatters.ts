import { displayName, stableRecordKey } from "@/lib/display";
import type { Role, UserRecord } from "../types";

export function roleLabel(role?: Role): string {
  if (role === "SUPER_ADMIN") return "Super Admin";
  if (role === "ADMIN") return "Admin";
  if (role === "HR") return "HR";
  if (role === "SALES_MANAGER") return "Sales Manager";
  if (role === "ACCOUNTS") return "Accounts";
  return "Sales User";
}

export function displayRole(role?: unknown): string {
  const key = String(role || "").trim().toUpperCase();
  if (key === "SUPER_ADMIN") return "Super Admin";
  if (key === "ADMIN") return "Admin";
  if (key === "HR") return "HR";
  if (key === "SALES_MANAGER") return "Sales Manager";
  if (key === "ACCOUNTS") return "Accounts";
  if (key === "SALES_USER" || key === "USER" || key === "SALES") return "Sales User";
  return key
    ? key.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
    : "Team Member";
}

export function displayDesignation(value?: unknown): string {
  const label = String(value || "").trim();
  if (!label) return "";
  return label.replace(/\bDirecgtor\b/gi, "Director");
}

export function displayCopy(value?: unknown): string {
  return String(value || "")
    .replace(/\bTommorow\b/g, "Tomorrow")
    .replace(/\btommorow\b/g, "tomorrow")
    .replace(/\bDirecgtor\b/gi, "Director");
}

export function displayAuditAction(value?: unknown): string {
  const key = String(value || "").trim().toUpperCase();
  const known: Record<string, string> = {
    LOCATION_CURRENT_VIEW: "Viewed current locations",
    LOCATION_HISTORY_VIEW: "Viewed location history",
    ATTENDANCE_CHECK_IN: "Checked in",
    ATTENDANCE_CHECK_OUT: "Checked out",
    LOCATION_TRACKING_START: "Started location tracking",
    LOCATION_TRACKING_STOP: "Stopped location tracking",
    CHAT_ATTACHMENT_OVERSIGHT_VIEW: "Viewed chat attachment",
  };
  return known[key] ?? displayRole(key);
}

export function normalizeUserRecord(
  value: unknown,
  index: number,
): UserRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<UserRecord>;
  const employeeId =
    typeof record.employeeId === "string" && record.employeeId.trim()
      ? record.employeeId.trim()
      : `LEGACY-${index + 1}`;
  const email = typeof record.email === "string" ? record.email.trim() : "";
  const id =
    typeof record.id === "string" && record.id.trim()
      ? record.id.trim()
      : stableRecordKey("legacy-user", employeeId, email, index);
  const role: Role = [
    "SUPER_ADMIN",
    "ADMIN",
    "SALES_USER",
    "HR",
    "SALES_MANAGER",
    "ACCOUNTS",
  ].includes(String(record.role))
    ? (record.role as Role)
    : "SALES_USER";

  return {
    ...(record as UserRecord),
    id,
    employeeId,
    name: displayName(record.name, employeeId || email),
    email,
    phone: typeof record.phone === "string" ? record.phone : "",
    location: typeof record.location === "string" ? record.location : "",
    territory: typeof record.territory === "string" ? record.territory : "",
    designation: displayDesignation(record.designation),
    department:
      typeof record.department === "string" ? record.department : "",
    bio: typeof record.bio === "string" ? record.bio : "",
    role,
    status:
      typeof record.status === "string" && record.status
        ? record.status
        : "INACTIVE",
    photoKey: typeof record.photoKey === "string" ? record.photoKey : null,
    clients: Number.isFinite(Number(record.clients))
      ? Number(record.clients)
      : 0,
    visitsMonth: Number.isFinite(Number(record.visitsMonth))
      ? Number(record.visitsMonth)
      : 0,
  };
}

export function firstName(value?: unknown): string {
  return displayName(value, "User").split(/\s+/)[0] || "User";
}

export function formatDate(value?: string | null): string {
  if (!value) return "-";
  const date = new Date(value.includes("T") ? value : `${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

export function formatLongDate(value: Date): string {
  return value
    .toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
    .toUpperCase();
}

export function shortDay(value: string): string {
  return new Date(`${value}T00:00:00`)
    .toLocaleDateString("en", { weekday: "short" })
    .slice(0, 2)
    .toUpperCase();
}

export function shortTrendDate(value: string): string {
  return new Date(`${value}T00:00:00`)
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short" })
    .toUpperCase();
}

export function relativeTime(value: string): string {
  const normalized = value.replace(" ", "T") + (value.includes("Z") ? "" : "Z");
  const diff = Date.now() - new Date(normalized).getTime();
  const minutes = Math.max(0, Math.round(diff / 60_000));
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function exportCsv(
  filename: string,
  rows: Record<string, unknown>[],
): void {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const safeCell = (value: unknown) => {
    const raw = String(value ?? "");
    const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${neutralized.replaceAll('"', '""')}"`;
  };
  const csv = [
    keys.map(safeCell).join(","),
    ...rows.map((row) =>
      keys
        .map((key) => safeCell(row[key]))
        .join(","),
    ),
  ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
