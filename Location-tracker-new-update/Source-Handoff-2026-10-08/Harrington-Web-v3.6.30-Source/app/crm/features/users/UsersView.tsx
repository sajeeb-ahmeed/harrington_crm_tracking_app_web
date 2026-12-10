"use client";

import { useMemo } from "react";
import { displayName, stableRecordKey } from "@/lib/display";
import type { Actor, UserRecord } from "../../types";
import { LOCATIONS } from "../../constants";
import { useListControls } from "../../hooks/useListControls";
import { MobileRecordCard, Pagination, SortableHeader } from "../../components/list-controls";
import { Avatar, EmptyState, Field, FilterBar, FilterChips, RowActionsMenu, SectionIntro, StatusPill, TableMeta } from "../../components/primitives";
import { roleLabel } from "../../utils/formatters";

export function UsersView({ actor, users, filters, setFilters, onSearch, onAdd, onView, onEdit, onArchive, onToggle, onResetPassword }: { actor: Actor; users: UserRecord[]; filters: typeof initialUserFilters; setFilters: (value: typeof initialUserFilters) => void; onSearch: () => void; onAdd: () => void; onView: (user: UserRecord) => void; onEdit: (user: UserRecord) => void; onArchive: (user: UserRecord) => void; onToggle: (user: UserRecord) => void; onResetPassword: (user: UserRecord) => void }) {
  const sorters = useMemo(() => ({
    name: (user: UserRecord) => displayName(user.name, user.employeeId || user.email),
    territory: (user: UserRecord) => user.territory,
    role: (user: UserRecord) => user.role,
    activity: (user: UserRecord) => user.visitsMonth,
    status: (user: UserRecord) => user.status,
  }), []);
  const list = useListControls(users, sorters, "name");

  return <div className="page-stack">
    <SectionIntro eyebrow="ACCESS & PEOPLE" title="Team users & administrators" body="Manage the complete team-member lifecycle: create, view, update, activate, archive, reset credentials, and inspect operational history." action={<button data-testid="add-user" className="primary-button" onClick={onAdd}>Add team member</button>} />
    <FilterBar onSubmit={onSearch}>
      <Field label="Name, email, phone"><input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} placeholder="Search team members" /></Field>
      <Field label="Location"><select value={filters.location} onChange={(event) => setFilters({ ...filters, location: event.target.value })}><option value="">All locations</option>{LOCATIONS.map((location) => <option key={location}>{location}</option>)}</select></Field>
      <Field label="Role"><select value={filters.role} onChange={(event) => setFilters({ ...filters, role: event.target.value })}><option value="ALL">All roles</option><option value="SUPER_ADMIN">Super Admin</option><option value="ADMIN">Admin</option><option value="HR">HR</option><option value="SALES_MANAGER">Sales Manager</option><option value="SALES_USER">Sales User</option><option value="ACCOUNTS">Accounts</option></select></Field>
      <Field label="Status"><select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="ALL">All status</option><option value="ACTIVE">Active</option><option value="PENDING">Pending approval</option><option value="INACTIVE">Archived / inactive</option></select></Field>
      <Field label="From"><input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></Field>
      <Field label="To"><input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></Field>
    </FilterBar>
    <FilterChips filters={filters} onReset={() => { setFilters(initialUserFilters); queueMicrotask(onSearch); }} />
    <div className="panel table-panel">
      <TableMeta count={list.total} label="team members" />
      <div className="table-scroll desktop-table">
        <table>
          <caption className="sr-only">Team users and administrators</caption>
          <thead><tr><SortableHeader label="Employee" sortKey="name" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><th scope="col">Contact</th><SortableHeader label="Territory" sortKey="territory" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><SortableHeader label="Role" sortKey="role" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><SortableHeader label="Activity" sortKey="activity" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><SortableHeader label="Status" sortKey="status" activeKey={list.sortKey} direction={list.sortDirection} onSort={list.toggleSort} /><th scope="col">Actions</th></tr></thead>
          <tbody>{list.pageItems.map((user, index) => {
            const name = displayName(user.name, user.employeeId || user.email);
            const rowKey = stableRecordKey("team-user", user.id, user.employeeId, user.email, index);
            const isSelf = actor.id === user.id;
            const canArchive = user.status !== "INACTIVE" && user.role !== "SUPER_ADMIN" && !isSelf;
            return <tr key={rowKey}>
              <td><div className="person-cell"><Avatar name={name} photoKey={user.photoKey} small /><div><strong>{name}</strong><span>{user.employeeId || "ID unavailable"}</span></div></div></td>
              <td><strong className="table-primary">{user.email || "Email unavailable"}</strong><span>{user.phone || "Phone unavailable"}</span></td>
              <td><strong className="table-primary">{user.territory || "Territory unavailable"}</strong><span>{user.location || "Location unavailable"}</span></td>
              <td>{roleLabel(user.role)}</td>
              <td><strong className="table-primary">{Number(user.visitsMonth || 0)} visits</strong><span>{Number(user.clients || 0)} active clients</span></td>
              <td><StatusPill status={user.status || "UNKNOWN"} /></td>
              <td><RowActionsMenu primaryLabel="View details" onPrimary={() => onView(user)}><button role="menuitem" onClick={() => onEdit(user)}>Edit employee</button><button role="menuitem" onClick={() => onResetPassword(user)}>Reset password</button><button role="menuitem" onClick={() => onToggle(user)} disabled={isSelf && user.status === "ACTIVE"}>{user.status === "ACTIVE" ? "Deactivate account" : user.status === "PENDING" ? "Approve account" : "Activate account"}</button>{canArchive && <button role="menuitem" className="danger-action" onClick={() => onArchive(user)}>Archive employee</button>}</RowActionsMenu></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <div className="mobile-record-list">{list.pageItems.map((user, index) => {
        const name = displayName(user.name, user.employeeId || user.email);
        return <MobileRecordCard key={stableRecordKey("mobile-team-user", user.id, user.employeeId, user.email, index)} title={name} subtitle={`${user.employeeId || "ID unavailable"} · ${roleLabel(user.role)}`} status={user.status || "UNKNOWN"} meta={[{ label: "Contact", value: `${user.email || "Email unavailable"} · ${user.phone || "Phone unavailable"}` }, { label: "Territory", value: `${user.territory || "Territory unavailable"} · ${user.location || "Location unavailable"}` }, { label: "Activity", value: `${Number(user.visitsMonth || 0)} visits · ${Number(user.clients || 0)} clients` }]} actions={<><button onClick={() => onView(user)}>Details</button><button className="gold-action" onClick={() => onEdit(user)}>Edit</button><button onClick={() => onResetPassword(user)}>Password</button></>} />;
      })}</div>
      {users.length === 0 && <EmptyState title="No team members found" body="Adjust filters or create a team member." />}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} totalPages={list.totalPages} onPage={list.setPage} onPageSize={list.setPageSize} />
    </div>
  </div>;
}

export const initialUserFilters = { search: "", location: "", role: "ALL", status: "ALL", from: "", to: "" };
