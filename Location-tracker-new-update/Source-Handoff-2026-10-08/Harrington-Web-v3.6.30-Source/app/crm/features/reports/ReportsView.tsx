"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CatalogRecord, ClientRecord, Dashboard, ReportData, ReportDay, ReportMonth, ReportVisit, Role, VerificationData, Visit } from "../../types";
import { ProgressBar, YearCalendarGrid, YearControl } from "../visits/VisitCalendar";
import { PaginatedCollection } from "../../components/list-controls";
import { Avatar, Definition, PanelHeader, SectionIntro, StatCard, StatusPill, TeamTable } from "../../components/primitives";
import { exportCsv, formatDate, relativeTime } from "../../utils/formatters";

export function ReportsView({ dashboard, clients, visits, catalogs, api }: { dashboard: Dashboard; clients: ClientRecord[]; visits: Visit[]; catalogs: CatalogRecord[]; api: (path: string, init?: RequestInit) => Promise<{ response: Response; data: Record<string, unknown> }> }) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentDay = now.getDate();
  const [tab, setTab] = useState<"daily" | "year" | "summary" | "verification">("daily");
  const [year, setYear] = useState(currentYear);
  const [report, setReport] = useState<ReportData | null>(null);
  const [verification, setVerification] = useState<VerificationData | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [selectedDay, setSelectedDay] = useState(currentDay);
  const [busy, setBusy] = useState(false);
  const blocked = catalogs.filter((item) => ["BLOCKED", "HOLD", "CONFIRMED_DUPLICATE"].includes(item.status)).length;
  const issued = catalogs.filter((item) => item.status.includes("ISSUED")).length;
  const completion = visits.length ? Math.round((visits.filter((v) => v.status === "COMPLETED").length / Math.max(visits.filter((v) => v.status !== "CANCELLED").length, 1)) * 100) : 0;
  const locations = useMemo(() => Object.entries(clients.reduce<Record<string, number>>((map, client) => { map[client.location] = (map[client.location] ?? 0) + 1; return map; }, {})).sort((a, b) => b[1] - a[1]), [clients]);
  const maxLocation = Math.max(...locations.map(([, count]) => count), 1);
  const selectedMonthReport = report?.months[selectedMonth] ?? null;
  const calendarDays = useMemo(() => selectedMonthReport ? buildReportCalendarDays(year, selectedMonth, selectedMonthReport.visits) : [], [year, selectedMonth, selectedMonthReport]);
  const selectedDayReport = calendarDays.find((day) => day?.day === selectedDay) ?? null;
  const isRunningMonth = year === currentYear && selectedMonth === currentMonth;

  const loadReport = useCallback(async () => {
    setBusy(true);
    try {
      const { response, data } = await api(`/api/reports?year=${year}`);
      if (!response.ok) throw new Error(String(data.error ?? "Could not load yearly report."));
      setReport(data as unknown as ReportData);
    } finally { setBusy(false); }
  }, [api, year]);
  const loadVerification = useCallback(async () => {
    setBusy(true);
    try {
      const { response, data } = await api("/api/system-verification");
      if (!response.ok) throw new Error(String(data.error ?? "Could not verify the system."));
      setVerification(data as unknown as VerificationData);
    } finally { setBusy(false); }
  }, [api]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadReport().catch(() => undefined); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadReport]);
  useEffect(() => {
    if (tab !== "verification" || verification) return;
    const timer = window.setTimeout(() => { void loadVerification().catch(() => undefined); }, 0);
    return () => window.clearTimeout(timer);
  }, [tab, verification, loadVerification]);
  const changeYear = (nextYear: number) => {
    setYear(nextYear);
    if (nextYear === currentYear) {
      setSelectedMonth(currentMonth);
      setSelectedDay(currentDay);
    } else {
      setSelectedMonth(0);
      setSelectedDay(1);
    }
  };
  const selectMonth = (month: number) => {
    setSelectedMonth(month);
    const monthReport = report?.months[month];
    if (year === currentYear && month === currentMonth) setSelectedDay(currentDay);
    else setSelectedDay(monthReport?.visits.length ? Number(monthReport.visits[0].visitDate.slice(8, 10)) : 1);
    setTab("daily");
  };
  const exportReport = async (filename: string, dataset: string, rows: Record<string, unknown>[]) => {
    const { response, data } = await api("/api/reports", { method: "POST", body: JSON.stringify({ dataset, recordCount: rows.length, year }) });
    if (!response.ok) { window.alert(String(data.error || "You are not authorized to export this report.")); return; }
    exportCsv(filename, rows);
  };
  const runSafeSync = async () => {
    setBusy(true);
    try {
      const { response, data } = await api("/api/system-verification", { method: "POST" });
      if (!response.ok) throw new Error(String(data.error ?? "Safe synchronization failed."));
      setVerification(data as unknown as VerificationData);
    } catch (error) { window.alert(error instanceof Error ? error.message : "Safe synchronization failed."); }
    finally { setBusy(false); }
  };

  return <div className="page-stack"><SectionIntro eyebrow="MANAGEMENT REPORTING" title="Daily field intelligence" body="Super Admin reporting opens directly on the running month. Every calendar date remains visible, including zero-activity days, with live visit titles, representatives, progress, outcomes, and follow-up status." action={<div className="button-group"><button className="secondary-button" onClick={() => void exportReport("harrington-visits.csv", "visit report", (report?.visits ?? visits) as unknown as Record<string, unknown>[])}>Export visits</button><button className="primary-button" onClick={() => void exportReport("harrington-clients.csv", "client report", clients as unknown as Record<string, unknown>[])}>Export clients</button></div>} />
    <div className="workspace-toolbar"><div className="view-tabs"><button className={tab === "daily" ? "active" : ""} onClick={() => setTab("daily")}>Daily month report</button><button className={tab === "year" ? "active" : ""} onClick={() => setTab("year")}>12-month overview</button><button className={tab === "summary" ? "active" : ""} onClick={() => setTab("summary")}>Executive summary</button><button className={tab === "verification" ? "active" : ""} onClick={() => setTab("verification")}>System verification</button></div>{tab !== "verification" && <YearControl year={year} onChange={changeYear} />}{busy && <span className="syncing-label">Synchronizing…</span>}</div>
    {tab === "daily" && report && selectedMonthReport && <>
      <RunningMonthHeader month={selectedMonthReport} year={year} running={isRunningMonth} selectedDay={selectedDayReport} />
      <MonthSelector months={report.months} selectedMonth={selectedMonth} currentMonth={currentMonth} currentYear={currentYear} year={year} onSelect={selectMonth} />
      <DailyMonthCalendar year={year} month={selectedMonth} days={calendarDays} selectedDay={selectedDay} onSelectDay={setSelectedDay} />
      <DailyReportDetail day={selectedDayReport} month={selectedMonthReport} />
    </>}
    {tab === "daily" && !report && <div className="panel detail-loading">Loading the running month daily report…</div>}
    {tab === "year" && report && <><YearReportCalendar months={report.months} selectedMonth={selectedMonth} onSelectMonth={selectMonth} /><ReportMonthDetail month={report.months[selectedMonth]} /></>}
    {tab === "year" && !report && <div className="panel detail-loading">Loading live 12-month reporting…</div>}
    {tab === "summary" && <>
      <div className="report-kpis"><StatCard label="Unique clients" value={report?.totals.clients ?? clients.length} note={`Active records · ${year}`} tone="navy" /><StatCard label="Visit completion" value={report?.totals.completionRate ?? completion} note="Percent completed" tone="green" suffix="%" /><StatCard label="Catalog visits" value={report?.totals.catalogVisits ?? visits.filter((visit) => visit.visitedWithCatalog).length} note={`${report?.totals.catalogDistributions ?? visits.filter((visit) => visit.catalogAction === "DISTRIBUTED").length} distributions`} tone="gold" /><StatCard label="Catalog controls" value={report?.totals.duplicateControls ?? blocked} note={`${report?.totals.catalogsIssued ?? issued} issued records`} tone="red" /></div>
      <div className="dashboard-grid"><div className="panel"><PanelHeader eyebrow="CLIENT COVERAGE" title="Clients by location" /><div className="horizontal-chart">{locations.map(([location, count]) => <div className="hbar" key={location}><span>{location}</span><div><i style={{ width: `${(count / maxLocation) * 100}%` }} /></div><strong>{count}</strong></div>)}</div></div><div className="panel"><PanelHeader eyebrow="TEAM SCORECARD" title="Current representative activity" /><TeamTable team={dashboard.team} /></div></div>
      {report && <div className="panel"><PanelHeader eyebrow={`${year} PERFORMANCE`} title="Monthly completion trend" /><div className="monthly-progress-row">{report.months.map((month) => <button key={month.month} onClick={() => selectMonth(month.month)}><span>{month.label.slice(0, 3)}</span><ProgressBar value={month.completionRate} /><strong>{month.total}</strong><small>{month.completionRate}%</small></button>)}</div></div>}
      <div className="panel report-table"><PanelHeader eyebrow="KPI DEFINITIONS" title="What these numbers mean" /><div className="definition-grid"><Definition term="Unique clients visited" text="Distinct canonical client records with at least one completed visit in the selected period." /><Definition term="Catalog distribution" text="A catalog allocated from a client visit after One Client, One Catalog verification." /><Definition term="Follow-up due" text="Visits with an open next action whose due date is today or within the next three days." /><Definition term="Active sales user" text="Enabled Sales User account with recorded operational access or activity." /></div></div>
    </>}
    {tab === "verification" && <SystemVerificationPanel data={verification} role={dashboard.actor.role} onRefresh={loadVerification} onSync={runSafeSync} busy={busy} />}
  </div>;
}

export function RunningMonthHeader({ month, year, running, selectedDay }: { month: ReportMonth; year: number; running: boolean; selectedDay: ReportDay | null }) {
  return <section className={`running-month-header ${running ? "active" : ""}`}><div><div className="running-month-title"><p className="eyebrow">{running ? "RUNNING MONTH · LIVE" : "SELECTED MONTH"}</p><h2>{month.label} {year}</h2><span>{running ? "Automatically opened for today" : "Historical or scheduled month report"}</span></div><div className="running-month-selected"><span>Selected date</span><strong>{selectedDay ? `${selectedDay.day} ${month.label}` : `${month.label} ${year}`}</strong><small>{selectedDay?.total ?? 0} visits · {selectedDay?.completionRate ?? 0}% completed</small></div></div><div className="running-month-metrics"><div><strong>{month.total}</strong><span>Total visits</span></div><div><strong>{month.completed}</strong><span>Completed</span></div><div><strong>{month.planned}</strong><span>Planned</span></div><div><strong>{month.followUp}</strong><span>Follow-up</span></div><div><strong>{month.completionRate}%</strong><span>Month progress</span></div></div></section>;
}

export function MonthSelector({ months, selectedMonth, currentMonth, currentYear, year, onSelect }: { months: ReportMonth[]; selectedMonth: number; currentMonth: number; currentYear: number; year: number; onSelect: (month: number) => void }) {
  return <section className="month-selector-panel"><div className="month-selector-heading"><div><p className="eyebrow">MONTH NAVIGATION</p><h3>Select any month to see every date</h3></div><span>All 12 months · live operational data</span></div><div className="month-selector-grid">{months.map((month) => {
    const running = year === currentYear && month.month === currentMonth;
    return <button key={month.month} className={`${selectedMonth === month.month ? "selected" : ""} ${running ? "running" : ""}`} onClick={() => onSelect(month.month)}><span>{month.label.slice(0, 3)}</span><strong>{month.total}</strong><small>{month.completionRate}%</small>{running && <em>Running</em>}</button>;
  })}</div></section>;
}

export function buildReportCalendarDays(year: number, month: number, visits: ReportVisit[]): (ReportDay | null)[] {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const mondayOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  const today = new Date();
  const cells: (ReportDay | null)[] = Array.from({ length: mondayOffset }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dayVisits = visits.filter((visit) => visit.visitDate === date);
    const completed = dayVisits.filter((visit) => visit.status === "COMPLETED").length;
    const planned = dayVisits.filter((visit) => visit.status === "PLANNED").length;
    const followUp = dayVisits.filter((visit) => visit.status === "FOLLOW_UP").length;
    const cancelled = dayVisits.filter((visit) => visit.status === "CANCELLED").length;
    const actionable = Math.max(dayVisits.length - cancelled, 0);
    cells.push({
      date,
      day,
      weekday: new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short" }),
      isToday: year === today.getFullYear() && month === today.getMonth() && day === today.getDate(),
      isFuture: new Date(`${date}T23:59:59`).getTime() > today.getTime(),
      total: dayVisits.length,
      completed,
      planned,
      followUp,
      cancelled,
      completionRate: actionable ? Math.round((completed / actionable) * 100) : 0,
      visits: dayVisits,
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function DailyMonthCalendar({ year, month, days, selectedDay, onSelectDay }: { year: number; month: number; days: (ReportDay | null)[]; selectedDay: number; onSelectDay: (day: number) => void }) {
  const label = new Date(year, month, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  return <section className="panel daily-calendar-panel"><PanelHeader eyebrow="DAILY REPORT CALENDAR" title={`${label} · every date`} action={<span className="calendar-total">Click a date for the full report</span>} /><div className="daily-calendar-scroll"><div className="daily-calendar-weekdays">{["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((weekday) => <span key={weekday}>{weekday}</span>)}</div><div className="daily-calendar-grid">{days.map((day, index) => day ? <button key={day.date} className={`daily-date-card ${day.day === selectedDay ? "selected" : ""} ${day.isToday ? "today" : ""} ${day.isFuture ? "future" : ""} ${day.total === 0 ? "empty" : ""}`} onClick={() => onSelectDay(day.day)}><header><div><strong>{day.day}</strong><span>{day.weekday}</span></div>{day.isToday && <em>Today</em>}<b>{day.total}</b></header><div className="daily-status-line"><i className="completed" style={{ flex: day.completed || 0 }} /><i className="follow" style={{ flex: day.followUp || 0 }} /><i className="planned" style={{ flex: day.planned || 0 }} /><i className="cancelled" style={{ flex: day.cancelled || 0 }} />{day.total === 0 && <i className="none" />}</div><div className="daily-date-summary"><span>{day.completed} completed</span><span>{day.planned} planned</span><span>{day.followUp} follow-up</span></div><div className="daily-visit-preview">{day.visits.slice(0, 2).map((visit) => <div key={visit.id}><strong>{visit.title || visit.clientName}</strong><span>{visit.userName}</span><small>{visit.progress}% · {visit.status.replaceAll("_", " ")}</small></div>)}{day.visits.length === 0 && <p>No field activity</p>}{day.visits.length > 2 && <em>+{day.visits.length - 2} more</em>}</div></button> : <div className="daily-date-card spacer" key={`spacer-${index}`} />)}</div></div></section>;
}


export function DailyReportDetail({ day, month }: { day: ReportDay | null; month: ReportMonth }) {
  if (!day) return null;
  return <section className="daily-report-layout">
    <article className="panel daily-detail-panel">
      <PanelHeader eyebrow="SELECTED DAY REPORT" title={`${day.weekday}, ${day.day} ${month.label}`} action={<span className="calendar-total">{day.total} visits · {day.completionRate}% complete</span>} />
      <PaginatedCollection
        key={`daily-${day.date}`}
        items={day.visits}
        pageSize={5}
        pageSizes={[5, 10, 20]}
        className="daily-detail-list"
        emptyTitle="No report recorded for this date"
        emptyBody="The date remains visible so Super Admin can verify complete daily coverage across the whole month."
        renderItem={(visit) => <article className="daily-report-row" key={visit.id}>
          <div className="daily-report-status"><StatusPill status={visit.status} /><strong>{visit.progress}%</strong></div>
          <div className="daily-report-copy">
            <p className="eyebrow">{visit.purpose}</p>
            <h4>{visit.title || visit.clientName}</h4>
            <span>{visit.clientName} · {visit.location}</span>
            <small className={`catalog-activity-label ${visit.catalogAction.toLowerCase()}`}>
              {visit.catalogAction === "DISTRIBUTED"
                ? `Catalog distributed${visit.catalogCode ? ` · ${visit.catalogCode}` : ""}`
                : visit.catalogAction === "PRESENTED"
                  ? "Visited with catalog · presented only"
                  : "Visited without catalog"}
            </small>
            <div className="daily-representative"><Avatar name={visit.userName} small /><div><b>{visit.userName}</b><small>Representative</small></div></div>
          </div>
          <div className="daily-report-progress">
            <ProgressBar value={visit.progress} />
            <div><span>Outcome</span><strong>{visit.outcome}</strong></div>
            <div><span>Product interest</span><strong>{visit.products}</strong></div>
          </div>
          <details>
            <summary>Full report details</summary>
            <div>
              <p><span>Client</span><strong>{visit.clientName}</strong></p>
              <p><span>Contact</span><strong>{visit.client?.contactName ?? "Not available"}</strong></p>
              <p><span>Phone</span><strong>{visit.client?.phone ?? "Not available"}</strong></p>
              <p><span>Email</span><strong>{visit.client?.email ?? "Not available"}</strong></p>
              <p><span>Business type</span><strong>{visit.client?.businessType || visit.client?.clientType || "Not available"}</strong></p>
              <p><span>Representative</span><strong>{visit.userName}</strong></p>
              <p><span>Location</span><strong>{visit.location}</strong></p>
              <p><span>Visited with catalog</span><strong>{visit.visitedWithCatalog ? "Yes" : "No"}</strong></p>
              <p><span>Catalog action</span><strong>{visit.catalogAction.replaceAll("_", " ")}</strong></p>
              <p><span>Catalog code</span><strong>{visit.catalogCode ?? "Not distributed"}</strong></p>
              <p><span>Received by</span><strong>{visit.catalogReceiver ?? "Not applicable"}</strong></p>
              <p><span>Follow-up date</span><strong>{visit.followUpDate ? formatDate(visit.followUpDate) : "Not required"}</strong></p>
              <p><span>Follow-up status</span><strong>{visit.followUpStatus ?? "Not required"}</strong></p>
              <p className="report-detail-wide"><span>Visit notes</span><strong>{visit.notes || "No notes"}</strong></p>
              <p className="report-detail-wide"><span>Catalog note</span><strong>{visit.catalogDistributionNote || "No distribution note"}</strong></p>
            </div>
          </details>
        </article>}
      />
    </article>
    <article className="panel representative-scorecard">
      <PanelHeader eyebrow="DAY SUMMARY" title={`${day.day} ${month.label} status`} />
      <div className="day-summary-metrics">
        <div><strong>{day.total}</strong><span>Total</span></div>
        <div><strong>{day.completed}</strong><span>Completed</span></div>
        <div><strong>{day.planned}</strong><span>Planned</span></div>
        <div><strong>{day.followUp}</strong><span>Follow-up</span></div>
        <div><strong>{day.cancelled}</strong><span>Cancelled</span></div>
        <div><strong>{day.completionRate}%</strong><span>Completion</span></div>
      </div>
      <div className="day-catalog-summary">
        <div><strong>{day.visits.filter((visit) => visit.visitedWithCatalog).length}</strong><span>With catalog</span></div>
        <div><strong>{day.visits.filter((visit) => visit.catalogAction === "DISTRIBUTED").length}</strong><span>Distributed</span></div>
      </div>
      <PanelHeader eyebrow="MONTH TEAM PROGRESS" title={`${month.label} representatives`} />
      <PaginatedCollection key={`daily-reps-${month.month}`} items={month.representatives} pageSize={5} pageSizes={[5, 10, 20]} className="representative-progress-list" emptyTitle="No representatives" emptyBody="No team activity in this month." renderItem={(rep) => <div key={rep.userId}><div><strong>{rep.name}</strong><span>{rep.total} visits · {rep.completed} completed</span></div><ProgressBar value={rep.completionRate} /><b>{rep.completionRate}%</b></div>} />
    </article>
  </section>;
}

export function YearReportCalendar({ months, selectedMonth, onSelectMonth }: { months: ReportMonth[]; selectedMonth: number; onSelectMonth: (month: number) => void }) {
  return <><div className="calendar-legend"><span><i className="complete" />Completed</span><span><i className="follow" />Follow-up</span><span><i className="plan" />Planned</span><span><i className="cancel" />Cancelled</span></div><YearCalendarGrid months={months} selectedMonth={selectedMonth} onSelectMonth={onSelectMonth} /></>;
}

export function ReportMonthDetail({ month }: { month: ReportMonth }) {
  return <section className="report-month-layout"><article className="panel month-detail-panel"><PanelHeader eyebrow="MONTH DETAIL" title={`${month.label} activities`} action={<span className="calendar-total">{month.total} visits</span>} /><PaginatedCollection key={`report-month-${month.month}`} items={month.visits} pageSize={10} pageSizes={[10, 20, 50]} className="month-detail-list" emptyTitle="No activities" emptyBody={`No visits are recorded for ${month.label}.`} renderItem={(visit) => <div className="calendar-visit-row report" key={visit.id}><div className="calendar-date-block"><strong>{new Date(`${visit.visitDate}T00:00:00`).getDate()}</strong><span>{new Date(`${visit.visitDate}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short" })}</span></div><div className="calendar-visit-copy"><h4>{visit.title}</h4><p>{visit.clientName} · {visit.purpose}</p><span>Representative: {visit.userName} · {visit.location}</span></div><div className="calendar-progress-cell"><ProgressBar value={visit.progress} /><small>{visit.progress}%</small></div><StatusPill status={visit.status} /></div>} /></article><article className="panel representative-scorecard"><PanelHeader eyebrow="REPRESENTATIVE PROGRESS" title={`${month.label} team scorecard`} /><PaginatedCollection key={`report-reps-${month.month}`} items={month.representatives} pageSize={5} pageSizes={[5, 10, 20]} className="representative-progress-list" emptyTitle="No representatives" emptyBody="No team activity in this month." renderItem={(rep) => <div key={rep.userId}><div><strong>{rep.name}</strong><span>{rep.total} visits · {rep.completed} completed</span></div><ProgressBar value={rep.completionRate} /><b>{rep.completionRate}%</b></div>} /></article></section>;
}

export function SystemVerificationPanel({ data, role, onRefresh, onSync, busy }: { data: VerificationData | null; role: Role; onRefresh: () => Promise<void>; onSync: () => Promise<void>; busy: boolean }) {
  if (!data) return <div className="panel detail-loading">Running system integrity verification…</div>;
  return <div className="verification-stack"><section className={`verification-hero ${data.overall.toLowerCase()}`}><div><p className="eyebrow">A–Z SYSTEM CHECK</p><h3>{data.overall === "PASS" ? "All core data checks passed" : data.overall === "WARN" ? "System is operational with warnings" : "Data integrity requires attention"}</h3><p>Operational records verified {relativeTime(data.generatedAt)}</p></div><StatusPill status={data.overall} /><div className="button-group"><button className="secondary-button" disabled={busy} onClick={() => onRefresh()}>Re-run verification</button>{role === "SUPER_ADMIN" && <button className="primary-button" disabled={busy} onClick={() => onSync()}>Run safe maintenance</button>}</div></section>
    {data.repaired && <div className="sync-result">Updated {data.repaired.visitTitles} visit titles, {data.repaired.followUpStates} follow-up states, {data.repaired.catalogVisitStates} catalog visit states, {data.repaired.clientBusinessTypes} client classifications, and {data.repaired.catalogSources} legacy catalog source records. No history was deleted.</div>}
    <section className="verification-counts">{Object.entries(data.counts).map(([label, value]) => <div key={label}><strong>{value}</strong><span>{label.replaceAll(/([A-Z])/g, " $1")}</span></div>)}</section>
    <section className="verification-grid">{data.checks.map((item) => <article key={item.key} className={`verification-check ${item.status.toLowerCase()}`}><div><StatusPill status={item.status} /><strong>{item.label}</strong></div><b>{item.count}</b><p>{item.detail}</p></article>)}</section>
    <section className="panel"><PanelHeader eyebrow="SEARCH PERFORMANCE" title="Record lookup coverage" /><div className="index-grid">{data.indexes.map((item) => <div key={item.collection}><strong>{item.collection}</strong><span>{item.indexes} lookup rules active</span></div>)}</div></section>
  </div>;
}

export function progressForVisit(status: string): number {
  if (status === "COMPLETED") return 100;
  if (status === "FOLLOW_UP") return 65;
  if (status === "PLANNED") return 25;
  return 0;
}
