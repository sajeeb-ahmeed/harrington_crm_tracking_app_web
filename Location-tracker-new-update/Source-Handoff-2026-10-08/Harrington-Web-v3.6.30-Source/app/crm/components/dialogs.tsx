"use client";

import { useEffect, useRef } from "react";
import type { ActionDialogField } from "../types";

export function ActionInputDialog({
  title,
  message,
  submitLabel,
  tone = "default",
  fields,
  onClose,
}: {
  title: string;
  message: string;
  submitLabel: string;
  tone?: "default" | "danger";
  fields: ActionDialogField[];
  onClose: (values: Record<string, string> | null) => void;
}) {
  const dialogRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose(null);
    };
    document.addEventListener("keydown", onKeyDown);
    dialogRef.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop confirmation-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose(null);
      }}
    >
      <section
        ref={dialogRef}
        className="confirmation-dialog action-input-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="confirmation-icon" aria-hidden="true">
          {tone === "danger" ? "!" : "✓"}
        </div>
        <div className="confirmation-copy">
          <p className="eyebrow">REVIEW & CONFIRM</p>
          <h3>{title}</h3>
          <p>{message}</p>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const values = Object.fromEntries(
              new FormData(event.currentTarget).entries(),
            ) as Record<string, string>;
            onClose(values);
          }}
        >
          <div className="action-dialog-fields">
            {fields.map((field) => (
              <label key={field.name}>
                <span>{field.label}</span>
                {field.type === "textarea" ? (
                  <textarea
                    name={field.name}
                    defaultValue={field.defaultValue}
                    placeholder={field.placeholder}
                    required={field.required}
                    rows={4}
                  />
                ) : (
                  <input
                    name={field.name}
                    type={field.type || "text"}
                    defaultValue={field.defaultValue}
                    placeholder={field.placeholder}
                    required={field.required}
                    minLength={field.minLength}
                  />
                )}
              </label>
            ))}
          </div>
          <div className="confirmation-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => onClose(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`primary-button ${tone === "danger" ? "danger-tone" : ""}`}
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export function ConfirmationDialog({
  title,
  message,
  confirmLabel = "Confirm",
  tone = "default",
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: "default" | "danger";
  onClose: (confirmed: boolean) => void;
}) {
  return (
    <div
      className="modal-backdrop confirmation-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose(false);
      }}
    >
      <section
        className="confirmation-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="confirmation-icon" aria-hidden="true">
          {tone === "danger" ? "!" : "✓"}
        </div>
        <div className="confirmation-copy">
          <p className="eyebrow">PLEASE CONFIRM</p>
          <h3>{title}</h3>
          <p>{message}</p>
        </div>
        <div className="confirmation-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => onClose(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`primary-button ${tone === "danger" ? "danger-tone" : ""}`}
            onClick={() => onClose(true)}
          >
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

