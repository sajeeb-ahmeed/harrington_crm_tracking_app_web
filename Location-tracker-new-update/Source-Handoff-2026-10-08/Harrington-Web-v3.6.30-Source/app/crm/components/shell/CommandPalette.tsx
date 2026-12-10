"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ClientRecord, UserRecord, View, Visit } from "../../types";
import type { NavItem } from "../../constants";

type Result = { key: string; label: string; meta: string; view: View };

export function CommandPalette({ open, onClose, items, clients, users, visits, onNavigate }: {
  open: boolean;
  onClose: () => void;
  items: NavItem[];
  clients: ClientRecord[];
  users: UserRecord[];
  visits: Visit[];
  onNavigate: (view: View) => void;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => inputRef.current?.focus());
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, onClose]);
  const results = useMemo<Result[]>(() => {
    const q = query.trim().toLowerCase();
    const all: Result[] = [
      ...items.map((item) => ({ key: `route-${item.id}`, label: item.label, meta: item.group, view: item.id })),
      ...clients.map((item) => ({ key: `client-${item.id}`, label: item.businessName, meta: "Client", view: "clients" as View })),
      ...users.map((item) => ({ key: `user-${item.id}`, label: item.name, meta: `${item.role} · User`, view: "users" as View })),
      ...visits.map((item) => ({ key: `visit-${item.id}`, label: item.title || item.purpose, meta: "Visit", view: "visits" as View })),
      { key: "task-route", label: "Tasks", meta: "Field Operations", view: "tasks" as View },
    ];
    return all.filter((item) => !q || `${item.label} ${item.meta}`.toLowerCase().includes(q)).slice(0, 12);
  }, [clients, items, query, users, visits]);
  if (!open) return null;
  return <div className="command-backdrop" role="presentation" onMouseDown={(e) => { if (e.currentTarget === e.target) onClose(); }}>
    <section className="command-palette" role="dialog" aria-modal="true" aria-label="Global search and command palette">
      <div className="command-search"><span aria-hidden="true">⌕</span><input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search clients, users, visits, tasks or modules…" aria-label="Search commands"/><kbd>Esc</kbd></div>
      <div className="command-results" role="listbox">
        {results.map((result) => <button key={result.key} type="button" onClick={() => { onNavigate(result.view); onClose(); }}><span>{result.label}</span><small>{result.meta}</small></button>)}
        {results.length === 0 && <p className="command-empty">No matching records or modules.</p>}
      </div>
    </section>
  </div>;
}
