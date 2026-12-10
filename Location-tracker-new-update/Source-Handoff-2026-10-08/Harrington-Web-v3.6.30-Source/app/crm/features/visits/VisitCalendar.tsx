"use client";

import type { ReportMonth, Role, Visit } from "../../types";
import { PaginatedCollection } from "../../components/list-controls";
import { PanelHeader, StatusPill } from "../../components/primitives";
import { formatDate } from "../../utils/formatters";

export function YearControl({ year, onChange }: { year: number; onChange: (year: number) => void }) {
  return <div className="year-control"><button onClick={() => onChange(year - 1)} aria-label="Previous year">‹</button><strong>{year}</strong><button onClick={() => onChange(year + 1)} aria-label="Next year">›</button></div>;
}

export function ProgressBar({ value }: { value: number }) {
  const safe = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return <div className="progress-track" aria-label={`${safe}% complete`}><i style={{ width: `${safe}%` }} /></div>;
}

export function progressForVisit(status: string): number {
  if (status === "COMPLETED") return 100;
  if (status === "FOLLOW_UP") return 70;
  if (status === "IN_PROGRESS") return 50;
  if (status === "CANCELLED") return 0;
  return 25;
}

export function VisitCard({ visit, onView, onEdit, onCancel }: { visit: Visit; onView: (visit: Visit) => void; onEdit: (visit: Visit) => void; onCancel: (visit: Visit) => void }) {
  const progress = visit.progress ?? progressForVisit(visit.status);
  const catalogSummary = visit.catalogAction === "DISTRIBUTED"
    ? `Distributed${visit.catalogCode ? ` · ${visit.catalogCode}` : ""}`
    : visit.catalogAction === "PRESENTED"
      ? "Presented only"
      : "No catalog";
  return <article className={`visit-card ${visit.status === "CANCELLED" ? "cancelled" : ""}`}>
    <div className="visit-date"><strong>{new Date(`${visit.visitDate}T00:00:00`).getDate()}</strong><span>{new Date(`${visit.visitDate}T00:00:00`).toLocaleDateString("en-GB", { month: "short" })}</span></div>
    <div className="visit-main">
      <div className="visit-title">
        <div><p className="visit-title-kicker">{visit.title || visit.purpose}</p><h3>{visit.clientName}</h3><p>{visit.purpose} · {visit.location}</p></div>
        <div className="visit-card-actions"><StatusPill status={visit.status} /><button className="secondary-button small" onClick={() => onView(visit)}>Details</button><button className="secondary-button small gold-action" onClick={() => onEdit(visit)}>Edit</button>{visit.status !== "CANCELLED" && <button className="secondary-button small danger-action" onClick={() => onCancel(visit)}>Cancel</button>}</div>
      </div>
      <div className="visit-progress"><div><strong>{visit.userName}</strong><span>Representative</span></div><ProgressBar value={progress} /><b>{progress}%</b></div>
      <div className="visit-details">
        <div><span>Outcome</span><strong>{visit.outcome}</strong></div>
        <div><span>Product interest</span><strong>{visit.products}</strong></div>
        <div><span>Catalog activity</span><strong className={`catalog-inline-status ${visit.catalogAction.toLowerCase()}`}>{catalogSummary}</strong></div>
        <div><span>Progress status</span><strong>{visit.status.replaceAll("_", " ")}</strong></div>
        {visit.dwellMinutes != null && <div><span>Dwell time</span><strong>{visit.dwellMinutes} minutes</strong></div>}
        {visit.nextAction && <div><span>Next action</span><strong>{visit.nextAction} · {formatDate(visit.followUpDate)}</strong></div>}
      </div>
      {visit.notes && <p className="visit-note">“{visit.notes}”</p>}
    </div>
  </article>;
}

export function buildVisitMonths(visits: Visit[]): ReportMonth[] {
  const labels = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return labels.map((label, month) => {
    const monthVisits = visits.filter((visit) => Number(visit.visitDate.slice(5, 7)) - 1 === month);
    const repMap = new Map<string, { userId: string; name: string; total: number; completed: number; planned: number; followUp: number; cancelled: number }>();
    for (const visit of monthVisits) {
      const rep = repMap.get(visit.userId) ?? { userId: visit.userId, name: visit.userName, total: 0, completed: 0, planned: 0, followUp: 0, cancelled: 0 };
      rep.total += 1;
      if (visit.status === "COMPLETED") rep.completed += 1;
      else if (visit.status === "PLANNED") rep.planned += 1;
      else if (visit.status === "FOLLOW_UP") rep.followUp += 1;
      else if (visit.status === "CANCELLED") rep.cancelled += 1;
      repMap.set(visit.userId, rep);
    }
    const completed = monthVisits.filter((visit) => visit.status === "COMPLETED").length;
    const planned = monthVisits.filter((visit) => visit.status === "PLANNED").length;
    const followUp = monthVisits.filter((visit) => visit.status === "FOLLOW_UP").length;
    const cancelled = monthVisits.filter((visit) => visit.status === "CANCELLED").length;
    const active = Math.max(monthVisits.length - cancelled, 0);
    return {
      month, label, total: monthVisits.length, completed, planned, followUp, cancelled,
      completionRate: active ? Math.round((completed / active) * 100) : 0,
      representatives: [...repMap.values()].map((rep) => ({ ...rep, completionRate: rep.total - rep.cancelled > 0 ? Math.round((rep.completed / (rep.total - rep.cancelled)) * 100) : 0 })).sort((a, b) => b.total - a.total),
      visits: monthVisits.map((visit) => ({ ...visit, month, userRole: "SALES_USER" as Role, progress: visit.progress ?? progressForVisit(visit.status) })),
    };
  });
}

export function YearCalendarGrid({ months, selectedMonth, onSelectMonth }: { months: ReportMonth[]; selectedMonth: number; onSelectMonth: (month: number) => void }) {
  return <section className="year-calendar-grid">{months.map((month) => <button className={`month-card ${selectedMonth === month.month ? "selected" : ""}`} key={month.month} onClick={() => onSelectMonth(month.month)}>
    <header><div><span>{String(month.month + 1).padStart(2, "0")}</span><h3>{month.label}</h3></div><strong>{month.total}</strong></header>
    <div className="month-progress"><ProgressBar value={month.completionRate} /><b>{month.completionRate}% complete</b></div>
    <div className="month-status-row"><span className="completed">{month.completed} completed</span><span className="planned">{month.planned} planned</span><span className="followup">{month.followUp} follow-up</span></div>
    <div className="month-preview">{month.visits.slice(0, 3).map((visit) => <div key={visit.id}><span>{visit.title || visit.clientName}</span><small>{visit.userName}</small><StatusPill status={visit.status} /></div>)}{month.visits.length === 0 && <p>No visits scheduled</p>}{month.visits.length > 3 && <em>+{month.visits.length - 3} more visits</em>}</div>
  </button>)}</section>;
}

export function MonthVisitDetail({ month, onView, onEdit, onCancel }: { month: ReportMonth; onView: (visit: Visit) => void; onEdit: (visit: Visit) => void; onCancel: (visit: Visit) => void }) {
  return <section className="panel month-detail-panel">
    <PanelHeader eyebrow="SELECTED MONTH" title={`${month.label} visit schedule`} action={<span className="calendar-total">{month.total} visits · {month.completionRate}% complete</span>} />
    <PaginatedCollection
      key={`visit-month-${month.month}`}
      items={month.visits}
      pageSize={10}
      pageSizes={[10, 20, 50]}
      className="month-detail-list"
      emptyTitle={`No visits in ${month.label}`}
      emptyBody="Use Record visit to add the first scheduled activity."
      renderItem={(visit) => <div className="calendar-visit-row" key={visit.id}>
        <div className="calendar-date-block"><strong>{new Date(`${visit.visitDate}T00:00:00`).getDate()}</strong><span>{new Date(`${visit.visitDate}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short" })}</span></div>
        <div className="calendar-visit-copy">
          <h4>{visit.title || visit.clientName}</h4>
          <p>{visit.clientName} · {visit.purpose}</p>
          <span>{visit.userName} · {visit.location}</span>
          <small className={`catalog-activity-label ${visit.catalogAction.toLowerCase()}`}>
            {visit.catalogAction === "DISTRIBUTED" ? `Catalog distributed${visit.catalogCode ? ` · ${visit.catalogCode}` : ""}` : visit.catalogAction === "PRESENTED" ? "Catalog presented" : "No catalog"}
          </small>
        </div>
        <div className="calendar-progress-cell"><ProgressBar value={visit.progress} /><small>{visit.progress}% progress</small></div>
        <StatusPill status={visit.status} />
        <div className="row-actions"><button onClick={() => onView(visit)}>Details</button><button className="gold-action" onClick={() => onEdit(visit)}>Edit</button>{visit.status !== "CANCELLED" && <button className="danger-action" onClick={() => onCancel(visit)}>Cancel</button>}</div>
      </div>}
    />
  </section>;
}
