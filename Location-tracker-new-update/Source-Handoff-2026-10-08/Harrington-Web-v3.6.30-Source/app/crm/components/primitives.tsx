"use client";

import Image from "next/image";
import { Children, type ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { displayName, initials } from "@/lib/display";
import type {
  Role,
  TeamMember,
  Visit,
} from "../types";
import { roleLabel } from "../utils/formatters";
import { reportClientPerformance } from "../performance-client";

export function BackButton({
  onClick,
  label = "Back",
  compact = false,
}: {
  onClick: () => void;
  label?: string;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      className={`back-button ${compact ? "compact" : ""}`}
      onClick={onClick}
      aria-label={label}
    >
      <span className="back-button-icon" aria-hidden="true">
        ←
      </span>
      <span>{label}</span>
    </button>
  );
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    triggerRef.current = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? []).filter((item) => !item.hasAttribute("disabled"));
    focusable()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0]; const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); triggerRef.current?.focus(); };
  }, [onClose]);
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <div className="modal-heading">
            <BackButton onClick={onClose} label="Back to previous view" compact />
            <div>
              <p className="eyebrow">HARRINGTON OPERATIONS</p>
              <h2>{title}</h2>
              <p>{subtitle}</p>
            </div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}

export function FilterBar({
  children,
  onSubmit,
}: {
  children: ReactNode;
  onSubmit: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const fields = Children.toArray(children);
  const primaryField = fields[0] ?? null;
  const additionalFields = fields.slice(1);
  return (
    <form
      className={`filter-bar ${mobileOpen ? "mobile-filter-open" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="mobile-filter-primary">
        {primaryField}
        {additionalFields.length > 0 && <button className="mobile-filter-toggle" type="button" aria-expanded={mobileOpen} onClick={() => setMobileOpen((open) => !open)}>{mobileOpen ? "Close filters" : "Filters"}</button>}
      </div>
      <div className="filter-extra-fields">{additionalFields}</div>
      <button className="filter-button" type="submit">
        Apply filters
      </button>
    </form>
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
      aria-live={tone === "loading" ? "polite" : undefined}
    >
      {tone === "loading" ? (
        <span className="skeleton-orbit" aria-hidden="true" />
      ) : (
        <span className="state-panel-symbol" aria-hidden="true">
          {tone === "error" ? "!" : "⌕"}
        </span>
      )}
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

export function Field({
  label,
  children,
  span = 1,
  required = false,
  helper,
  error,
}: {
  label: string;
  children: ReactNode;
  span?: number;
  required?: boolean;
  helper?: string;
  error?: string;
}) {
  const descriptionId = useId();
  return (
    <label className={`field ${span === 2 ? "span-2" : ""} ${error ? "field-invalid" : ""}`}>
      <span>{label}{required && <b className="required-marker" aria-hidden="true"> *</b>} {required && <span className="sr-only">required</span>}</span>
      {children}
      {(helper || error) && <small id={descriptionId} className={error ? "field-error" : "field-helper"} role={error ? "alert" : undefined}>{error || helper}</small>}
    </label>
  );
}

export function PasswordField({ name = "password", label = "Temporary password", required = true, error, onInput }: { name?: string; label?: string; required?: boolean; error?: string; onInput?: () => void }) {
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState("");
  const rules = [
    ["At least 12 characters", value.length >= 12],
    ["One uppercase letter", /[A-Z]/.test(value)],
    ["One lowercase letter", /[a-z]/.test(value)],
    ["One number", /\d/.test(value)],
  ] as const;
  const score = rules.filter(([, ok]) => ok).length;
  return <div className={`field password-field ${error ? "field-invalid" : ""}`}>
    <span>{label}{required && <b className="required-marker"> *</b>}</span>
    <div className="password-control"><input name={name} type={visible ? "text" : "password"} value={value} onChange={(event) => { setValue(event.target.value); onInput?.(); }} minLength={12} autoComplete="new-password" required={required} aria-invalid={error ? true : undefined} aria-describedby={`${name}-requirements${error ? ` ${name}-error` : ""}`} /><button type="button" className="input-action" onClick={() => setVisible((current) => !current)} aria-label={visible ? "Hide password" : "Show password"}>{visible ? "Hide" : "Show"}</button><button type="button" className="input-action" disabled={!value} onClick={() => void navigator.clipboard?.writeText(value)} aria-label="Copy password securely">Copy</button></div>
    {error && <small id={`${name}-error`} className="field-error" role="alert">{error}</small>}
    <div className="password-strength" aria-live="polite"><span>Strength: {score < 2 ? "Weak" : score < 4 ? "Good" : "Strong"}</span><progress max={4} value={score} /></div>
    <ul id={`${name}-requirements`} className="password-requirements">{rules.map(([text, ok]) => <li key={text} className={ok ? "met" : ""}>{ok ? "✓" : "○"} {text}</li>)}</ul>
  </div>;
}

export function FormActions({ submit, onCancel }: { submit: string; onCancel?: () => void }) {
  return (
    <div className="form-actions sticky-action-footer">
      <span>Fields marked * are required. Validation appears before submission.</span>
      <div>{onCancel && <button className="secondary-button" type="button" onClick={onCancel}>Cancel</button>}<button className="primary-button" type="submit">{submit}</button></div>
    </div>
  );
}

export function RowActionsMenu({ primaryLabel, onPrimary, children }: { primaryLabel: string; onPrimary: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement | null>(null);
  useEffect(() => { const close = (event: MouseEvent) => { if (!wrapper.current?.contains(event.target as Node)) setOpen(false); }; document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close); }, []);
  return <div className="row-action-group" ref={wrapper}><button type="button" className="row-primary-action" onClick={onPrimary}>{primaryLabel}</button><button type="button" className="overflow-trigger" aria-label="More actions" aria-expanded={open} onClick={() => setOpen((current) => !current)}>•••</button>{open && <div className="row-action-menu" role="menu" onClick={() => setOpen(false)}>{children}</div>}</div>;
}

export function FilterChips({ filters, onReset }: { filters: Record<string, string>; onReset: () => void }) {
  const active = Object.entries(filters).filter(([, value]) => Boolean(value) && value !== "ALL");
  if (!active.length) return null;
  return <div className="active-filter-bar" aria-label="Active filters"><span>Active filters:</span>{active.map(([key, value]) => <span className="filter-chip" key={key}>{key.replace(/([A-Z])/g, " $1")}: {value}</span>)}<button type="button" onClick={onReset}>Reset filters</button></div>;
}

export function SectionIntro({
  eyebrow,
  title,
  body,
  action,
}: {
  eyebrow: string;
  title: string;
  body: string;
  action: ReactNode;
}) {
  return (
    <section className="section-intro">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h2>{title}</h2>
        <p>{body}</p>
      </div>
      {action}
    </section>
  );
}

export function StatCard({
  label,
  value,
  note,
  comparison,
  tone,
  icon,
  suffix = "",
  onClick,
}: {
  label: string;
  value: number;
  note: string;
  comparison?: string;
  tone: string;
  icon?: ReactNode;
  suffix?: string;
  onClick?: () => void;
}) {
  const content = (
    <>
      <div className="stat-icon" aria-hidden="true">{icon ?? label.charAt(0)}</div>
      <div className="stat-content">
        <p>{label}</p>
        <strong>
          {value}
          {suffix}
        </strong>
        <span>{note}</span>
        {comparison && <small>{comparison}</small>}
      </div>
      {onClick && (
        <span className="stat-link" aria-hidden="true">
          View {label.toLowerCase()} →
        </span>
      )}
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={`stat-card ${tone} motion-card`}
      onClick={onClick}
      aria-label={`${label}: ${value}${suffix}. ${note}. Open related records.`}
    >
      {content}
    </button>
  ) : (
    <article className={`stat-card ${tone} motion-card`}>{content}</article>
  );
}

export function PanelHeader({
  eyebrow,
  title,
  action,
}: {
  eyebrow: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <header className="panel-header">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h3>{title}</h3>
      </div>
      {action}
    </header>
  );
}

export function TableMeta({
  count,
  label,
  onExport,
}: {
  count: number;
  label: string;
  onExport?: () => void;
}) {
  return (
    <div className="table-meta">
      <p>
        <strong>{count}</strong> {label}
      </p>
      {onExport && (
        <button className="secondary-button small" onClick={onExport}>
          Export CSV
        </button>
      )}
    </div>
  );
}

export function Avatar({
  name,
  photoKey,
  small = false,
}: {
  name?: unknown;
  photoKey?: string | null;
  small?: boolean;
}) {
  const safeName = displayName(name);
  return photoKey ? (
    <Image
      className={`avatar ${small ? "small" : ""}`}
      src={`/api/photos?key=${encodeURIComponent(photoKey)}`}
      alt={`${safeName} profile`}
      width={96}
      height={96}
      unoptimized
      onError={() => reportClientPerformance("PHOTO_FAILURE", "profile-photo", "Protected profile photo failed to render.", { photoKey: photoKey.slice(0, 80) })}
    />
  ) : (
    <span className={`avatar initials ${small ? "small" : ""}`}>
      {initials(safeName)}
    </span>
  );
}

export function StatusPill({ status }: { status?: unknown }) {
  const safeStatus =
    typeof status === "string" && status.trim() ? status.trim() : "UNKNOWN";
  return (
    <span
      className={`status-pill ${safeStatus
        .toLowerCase()
        .replaceAll("_", "-")
        .replaceAll(" ", "-")}`}
    >
      {safeStatus.replaceAll("_", " ")}
    </span>
  );
}

export function TeamTable({ team }: { team: TeamMember[] }) {
  return (
    <div className="team-list">
      {team.map((member, index) => (
        <div className="team-row" key={member.id}>
          <span className="rank">{String(index + 1).padStart(2, "0")}</span>
          <Avatar name={member.name} photoKey={member.photoKey} small />
          <div className="team-name">
            <strong>{member.name}</strong>
            <span>
              {roleLabel(member.role)} · {member.location}
            </span>
          </div>
          <div>
            <strong>{member.visits}</strong>
            <span>visits</span>
          </div>
          <div>
            <strong>{member.clients}</strong>
            <span>clients</span>
          </div>
          <div>
            <strong>{member.followUps}</strong>
            <span>follow-ups</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function UpcomingList({ visits }: { visits: Visit[] }) {
  return (
    <div className="upcoming-list">
      {visits.map((visit) => {
        const visitDate = new Date(`${visit.visitDate}T00:00:00`);
        return (
          <div className="upcoming-row" key={visit.id}>
            <div className="date-chip">
              <strong>{visitDate.getDate()}</strong>
              <span>{visitDate.toLocaleDateString("en", { month: "short" })}</span>
            </div>
            <div>
              <strong>{visit.clientName}</strong>
              <p>{visit.purpose}</p>
            </div>
            <span>{visit.location}</span>
          </div>
        );
      })}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  compact = false,
}: {
  title: string;
  body: string;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state ${compact ? "compact" : ""}`}>
      <span aria-hidden="true">⌕</span>
      <h4>{title}</h4>
      <p>{body}</p>
    </div>
  );
}

export function SummaryItem({ label, value }: { label: string; value: number }) {
  return (
    <div className="summary-item">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

export function Definition({ term, text }: { term: string; text: string }) {
  return (
    <div className="definition">
      <strong>{term}</strong>
      <p>{text}</p>
    </div>
  );
}

export function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="detail">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export type { Role };
