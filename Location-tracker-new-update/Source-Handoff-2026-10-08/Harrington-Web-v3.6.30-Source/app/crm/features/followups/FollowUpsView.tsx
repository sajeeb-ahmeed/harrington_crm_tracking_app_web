"use client";

import { useMemo } from "react";
import { displayName, stableRecordKey } from "@/lib/display";
import type { Actor, FollowUpRecord, UserRecord } from "../../types";
import { useListControls } from "../../hooks/useListControls";
import { MobileRecordCard, Pagination, SortableHeader } from "../../components/list-controls";
import { EmptyState, Field, FilterBar, SectionIntro, StatusPill, SummaryItem, TableMeta } from "../../components/primitives";
import { exportCsv, formatDate, roleLabel } from "../../utils/formatters";

export function FollowUpsView({ followUps, users, actor, filters, setFilters, onSearch, onView, onEdit, onUpdate }: { followUps: FollowUpRecord[]; users: UserRecord[]; actor: Actor; filters: { search: string; status: string; user: string; from: string; to: string }; setFilters: (value: { search: string; status: string; user: string; from: string; to: string }) => void; onSearch: () => void; onView: (item: FollowUpRecord) => void; onEdit: (item: FollowUpRecord) => void; onUpdate: (item: FollowUpRecord, status: "COMPLETED" | "CANCELLED") => void }) {
  const open = followUps.filter((item) => item.status === "OPEN").length;
  const overdue = followUps.filter((item) => item.overdue).length;
  const completed = followUps.filter((item) => item.status === "COMPLETED").length;
  const sorters = useMemo(() => ({ client: (item: FollowUpRecord) => item.clientName, owner: (item: FollowUpRecord) => item.userName, due: (item: FollowUpRecord) => item.dueDate, status: (item: FollowUpRecord) => item.overdue && item.status === "OPEN" ? "OVERDUE" : item.status }), []);
  const list = useListControls(followUps, sorters, "due");
  return <div className="page-stack">
    <SectionIntro eyebrow="NEXT ACTION CONTROL" title={actor.role === "SALES_USER" ? "My follow-ups" : "Team follow-ups"} body="Create through visits, read complete context, update action and due date, complete, cancel, or archive while preserving the activity history." action={<button className="secondary-button" onClick={onSearch}>Refresh list</button>} />
    <div className="visit-summary-strip"><SummaryItem label="Total shown" value={followUps.length} /><SummaryItem label="Open" value={open} /><SummaryItem label="Overdue" value={overdue} /><SummaryItem label="Completed" value={completed} /></div>
    <FilterBar onSubmit={onSearch}>
      <Field label="Client, owner, action"><input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Search follow-ups" /></Field>
      {actor.role !== "SALES_USER" && <Field label="Owner"><select value={filters.user} onChange={(e) => setFilters({ ...filters, user: e.target.value })}><option value="ALL">All team members</option>{users.filter((user) => user.status === "ACTIVE" && Boolean(user.id)).map((user, index) => <option key={stableRecordKey("owner-option", user.id, user.employeeId, index)} value={user.id}>{displayName(user.name, user.employeeId)} · {roleLabel(user.role)}</option>)}</select></Field>}
      <Field label="Status"><select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="ALL">All status</option><option value="OPEN">Open</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option></select></Field>
      <Field label="Due from"><input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></Field>
      <Field label="Due to"><input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></Field>
    </FilterBar>
    <div className="panel table-panel"><TableMeta count={list.total} label="follow-up actions" onExport={() => exportCsv("harrington-follow-ups.csv", followUps)} />
      <div className="table-scroll desktop-table"><table><caption className="sr-only">Client follow-up records</caption><thead><tr><SortableHeader label="Client & action" sortKey="client" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><SortableHeader label="Owner" sortKey="owner" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><th scope="col">Visit context</th><SortableHeader label="Due date" sortKey="due" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><SortableHeader label="Status" sortKey="status" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><th scope="col">Actions</th></tr></thead><tbody>{list.pageItems.map((item) => <tr key={item.id} className={item.overdue ? "overdue-row" : ""}><td><strong className="table-primary">{item.clientName}</strong><span>{item.action}</span></td><td><strong className="table-primary">{item.userName}</strong><span>{roleLabel(item.userRole)}</span></td><td><strong className="table-primary">{item.purpose}</strong><span>{item.outcome} · {item.location}</span></td><td><strong className={item.overdue ? "danger-text" : "table-primary"}>{formatDate(item.dueDate)}</strong><span>{item.overdue ? "Overdue" : `Visit ${formatDate(item.visitDate)}`}</span></td><td><StatusPill status={item.overdue && item.status === "OPEN" ? "OVERDUE" : item.status} /></td><td><div className="row-actions"><button onClick={() => onView(item)}>Details</button><button className="gold-action" onClick={() => onEdit(item)}>Edit</button>{item.status === "OPEN" && <><button onClick={() => onUpdate(item, "COMPLETED")}>Complete</button><button className="danger-action" onClick={() => onUpdate(item, "CANCELLED")}>Cancel</button></>}</div></td></tr>)}</tbody></table></div>
      <div className="mobile-record-list">{list.pageItems.map((item) => <MobileRecordCard key={item.id} title={item.clientName} subtitle={item.action} status={item.overdue && item.status === "OPEN" ? "OVERDUE" : item.status} meta={[{ label: "Owner", value: `${item.userName} · ${roleLabel(item.userRole)}` }, { label: "Due", value: formatDate(item.dueDate) }, { label: "Visit", value: `${item.purpose} · ${item.location}` }]} actions={<><button onClick={() => onView(item)}>Details</button><button className="gold-action" onClick={() => onEdit(item)}>Edit</button>{item.status === "OPEN" && <button onClick={() => onUpdate(item, "COMPLETED")}>Complete</button>}</>} />)}</div>
      {followUps.length === 0 && <EmptyState title="No follow-ups found" body="Adjust filters or record a visit that requires a next action." />}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} totalPages={list.totalPages} onPage={list.setPage} onPageSize={list.setPageSize} />
    </div>
  </div>;
}
