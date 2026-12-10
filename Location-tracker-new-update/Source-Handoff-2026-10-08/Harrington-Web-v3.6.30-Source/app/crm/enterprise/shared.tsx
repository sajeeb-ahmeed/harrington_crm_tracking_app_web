"use client";

import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  LocateFixed,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type {
  EnterpriseActor,
  EnterprisePagination,
} from "./contracts";
import {
  formatAttendanceDuration,
  formatDurationMinutes,
  type AttendanceDurationSource,
} from "@/lib/domain/attendance-duration";

export function has(actor: EnterpriseActor, permission: string): boolean {
  return actor.permissions?.includes(permission) ?? false;
}

let displayBusinessTimeZone = "Asia/Dhaka";

export function setBusinessTimeZone(value?: string | null): void {
  if (!value) return;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value }).format(new Date());
    displayBusinessTimeZone = value;
  } catch {
    // Keep the last server-validated timezone instead of accepting an invalid value.
  }
}

export function businessTimeZone(): string {
  return displayBusinessTimeZone;
}

export function dateTime(value?: string | Date | null): string {
  return value
    ? new Intl.DateTimeFormat("en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: displayBusinessTimeZone,
      }).format(new Date(value))
    : "—";
}

export function dateOnly(value?: string | Date | null): string {
  if (!value) return "—";
  const normalized = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00Z`)
    : new Date(value);
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: displayBusinessTimeZone,
  }).format(normalized);
}

export function duration(minutes = 0): string {
  return formatDurationMinutes(minutes);
}

export function sessionDuration(
  session: AttendanceDurationSource,
  nowMs = Date.now(),
): string {
  return formatAttendanceDuration(session, nowMs);
}

export function useMinuteClock(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNowMs(Date.now());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, []);
  return nowMs;
}

export function value(input: unknown): string {
  return input == null || input === "" ? "—" : String(input);
}

export function PageShell({
  title,
  description,
  icon,
  actions,
  children,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="enterprise-page page-enter">
      <div className="enterprise-heading">
        <div className="enterprise-heading-copy">
          <span className="enterprise-heading-icon">{icon}</span>
          <div>
            <p className="eyebrow">Harrington command center</p>
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
        </div>
        {actions && <div className="enterprise-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function StatePanel({
  title,
  detail,
  tone = "empty",
}: {
  title: string;
  detail: string;
  tone?: "empty" | "error" | "loading";
}) {
  return (
    <div
      className={`enterprise-state ${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {tone === "loading" ? (
        <span className="skeleton-orbit" />
      ) : tone === "error" ? (
        <CircleAlert size={24} />
      ) : (
        <CheckCircle2 size={24} />
      )}
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

export function Pager({
  pagination,
  onPage,
  noun = "records",
}: {
  pagination: EnterprisePagination;
  onPage: (page: number) => void;
  noun?: string;
}) {
  if (pagination.totalPages <= 1) return null;
  return (
    <div className="enterprise-pager" aria-label="Pagination">
      <span>
        {pagination.total.toLocaleString()} {noun} · page {pagination.page} of{" "}
        {pagination.totalPages}
      </span>
      <div>
        <button
          className="icon-button"
          aria-label="Previous page"
          disabled={pagination.page <= 1}
          onClick={() => onPage(pagination.page - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          className="icon-button"
          aria-label="Next page"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() => onPage(pagination.page + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}

export function DetailDrawer({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    closeRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [onClose]);

  return (
    <div
      className="detail-drawer-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <aside
        ref={drawerRef}
        className="detail-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="detail-drawer-head">
          <div>
            <p className="eyebrow">Complete detail view</p>
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            ref={closeRef}
            className="icon-button"
            aria-label="Close detail"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="detail-drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export function useDeferredLoad(load: () => void | Promise<void>): void {
  useEffect(() => {
    const timerId = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timerId);
  }, [load]);
}

export function GeoAction({
  label,
  onPosition,
  onError,
  disabled,
}: {
  label: string;
  onPosition: (position: GeolocationPosition) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="primary-button"
      disabled={disabled || busy}
      onClick={() => {
        if (!navigator.geolocation) {
          onError?.("This browser does not provide geolocation.");
          return;
        }
        setBusy(true);
        const capture = (retry: boolean) => navigator.geolocation.getCurrentPosition(
          (position) => {
            if (position.coords.accuracy > 100 && retry) {
              capture(false);
              return;
            }
            setBusy(false);
            onPosition(position);
          },
          (error) => {
            setBusy(false);
            onError?.(
              error.code === error.PERMISSION_DENIED
                ? "Location permission is required for this action."
                : "Current GPS position could not be obtained.",
            );
          },
          { enableHighAccuracy: true, timeout: 15_000, maximumAge: 5_000 },
        );
        capture(true);
      }}
    >
      <LocateFixed size={17} />
      {busy ? "Getting GPS…" : label}
    </button>
  );
}

export function Metric({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint: string;
}) {
  return (
    <article className="enterprise-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{hint}</small>
    </article>
  );
}

export function StatusBadge({
  value: status,
  critical = false,
}: {
  value?: unknown;
  critical?: boolean;
}) {
  const safeStatus =
    typeof status === "string" && status.trim() ? status.trim() : "UNKNOWN";
  const normalized = safeStatus.toLowerCase().replaceAll("_", "-");
  return (
    <span className={`enterprise-status ${normalized} ${critical ? "critical" : ""}`}>
      <i />
      {safeStatus.replaceAll("_", " ")}
    </span>
  );
}

export function DetailGrid({ rows }: { rows: [string, unknown][] }) {
  return (
    <dl className="detail-grid">
      {rows.map(([label, detail]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value(detail)}</dd>
        </div>
      ))}
    </dl>
  );
}
