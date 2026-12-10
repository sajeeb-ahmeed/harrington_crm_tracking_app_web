"use client";

import { useMemo, useState } from "react";
import { displayName, stableRecordKey } from "@/lib/display";
import type { Actor, UserRecord, Visit } from "../../types";
import { LOCATIONS } from "../../constants";
import { useListControls } from "../../hooks/useListControls";
import { Pagination } from "../../components/list-controls";
import { EmptyState, Field, FilterBar, SectionIntro, SummaryItem } from "../../components/primitives";
import { MonthVisitDetail, VisitCard, YearCalendarGrid, YearControl, buildVisitMonths, progressForVisit } from "./VisitCalendar";

export function VisitsView({ actor, visits, users, filters, setFilters, onSearch, onAdd, onView, onEdit, onCancel }: { actor: Actor; visits: Visit[]; users: UserRecord[]; filters: typeof initialVisitFilters; setFilters: (value: typeof initialVisitFilters) => void; onSearch: () => void; onAdd: () => void; onView: (visit: Visit) => void; onEdit: (visit: Visit) => void; onCancel: (visit: Visit) => void }) {
  const [mode, setMode] = useState<"list" | "calendar">("list");
  const [calendarYear, setCalendarYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const sorters = useMemo(() => ({ date: (visit: Visit) => visit.visitDate, client: (visit: Visit) => visit.clientName, representative: (visit: Visit) => visit.userName, progress: (visit: Visit) => visit.progress ?? progressForVisit(visit.status), status: (visit: Visit) => visit.status }), []);
  const list = useListControls(visits, sorters, "date");
  const yearVisits = useMemo(() => visits.filter((visit) => Number(visit.visitDate.slice(0, 4)) === calendarYear), [visits, calendarYear]);
  const months = useMemo(() => buildVisitMonths(yearVisits), [yearVisits]);
  return <div className="page-stack">
    <SectionIntro eyebrow="FIELD ACTIVITY" title="Client visits" body={actor.role === "SALES_USER" ? "Manage your field activity through live list and professional 12-month calendar views with progress, details, and follow-up visibility." : "Live visit records with list and professional 12-month calendar views, representative ownership, progress, full details, editing, and controlled cancellation."} action={<button data-testid="add-visit" className="primary-button" onClick={onAdd}>Record visit</button>} />
    <div className="workspace-toolbar"><div className="view-tabs" role="tablist" aria-label="Visit view"><button role="tab" aria-selected={mode === "list"} className={mode === "list" ? "active" : ""} onClick={() => setMode("list")}>List view</button><button role="tab" aria-selected={mode === "calendar"} className={mode === "calendar" ? "active" : ""} onClick={() => setMode("calendar")}>12-month calendar</button></div>{mode === "list" ? <label className="compact-sort">Sort by<select value={list.sortKey} onChange={(event) => list.toggleSort(event.target.value)}><option value="date">Visit date</option><option value="client">Client</option><option value="representative">Representative</option><option value="progress">Progress</option><option value="status">Status</option></select><button type="button" aria-label="Reverse sort order" onClick={() => list.toggleSort(list.sortKey)}>{list.sortDirection === "asc" ? "Ascending ↑" : "Descending ↓"}</button></label> : <YearControl year={calendarYear} onChange={setCalendarYear} />}</div>
    <div className="visit-summary-strip"><SummaryItem label="Total shown" value={visits.length} /><SummaryItem label="Completed" value={visits.filter((v) => v.status === "COMPLETED").length} /><SummaryItem label="With catalog" value={visits.filter((v) => v.visitedWithCatalog).length} /><SummaryItem label="Catalog distributed" value={visits.filter((v) => v.catalogAction === "DISTRIBUTED").length} /></div>
    <FilterBar onSubmit={onSearch}>
      <Field label="Title, client, product"><input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Search visits" /></Field>
      <Field label="Representative"><select value={filters.user} onChange={(e) => setFilters({ ...filters, user: e.target.value })}><option value="ALL">All representatives</option>{users.filter((user) => Boolean(user.id) && ["ADMIN", "SALES_USER"].includes(user.role)).map((user, index) => <option key={stableRecordKey("visit-user-filter", user.id, user.employeeId, index)} value={user.id}>{displayName(user.name, user.employeeId)}</option>)}</select></Field>
      <Field label="Location"><select value={filters.location} onChange={(e) => setFilters({ ...filters, location: e.target.value })}><option value="">All locations</option>{LOCATIONS.map((x) => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Status"><select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="ALL">All status</option><option value="PLANNED">Planned</option><option value="IN_PROGRESS">In progress</option><option value="COMPLETED">Completed</option><option value="FOLLOW_UP">Follow-up</option><option value="CANCELLED">Cancelled</option></select></Field>
      <Field label="Catalog activity"><select value={filters.catalog} onChange={(e) => setFilters({ ...filters, catalog: e.target.value })}><option value="ALL">All catalog activity</option><option value="WITH_CATALOG">Visited with catalog</option><option value="DISTRIBUTED">Catalog distributed</option><option value="WITHOUT_CATALOG">Visited without catalog</option></select></Field>
      <Field label="From"><input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></Field>
      <Field label="To"><input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></Field>
    </FilterBar>
    {mode === "list" ? <div className="panel paginated-card-list"><div className="visit-list">{list.pageItems.map((visit) => <VisitCard key={visit.id} visit={visit} onView={onView} onEdit={onEdit} onCancel={onCancel} />)}{visits.length === 0 && <EmptyState title="No visits found" body="Adjust filters or record a visit." />}</div><Pagination page={list.page} pageSize={list.pageSize} total={list.total} totalPages={list.totalPages} onPage={list.setPage} onPageSize={list.setPageSize} /></div> : <>
      <YearCalendarGrid months={months} selectedMonth={selectedMonth} onSelectMonth={setSelectedMonth} />
      <MonthVisitDetail month={months[selectedMonth]} onView={onView} onEdit={onEdit} onCancel={onCancel} />
    </>}
  </div>;
}

export const initialVisitFilters = { search: "", location: "", status: "ALL", user: "ALL", catalog: "ALL", from: "", to: "" };
