"use client";

import { MapPinned, Route } from "lucide-react";
import { useState } from "react";
import type { FollowUpRecord, UserDetails, Visit } from "../../types";
import { normalizedClientType } from "../../constants";
import { PaginatedCollection } from "../../components/list-controls";
import { Avatar, Detail, StatusPill, SummaryItem } from "../../components/primitives";
import { formatDate, formatDateTime, relativeTime, roleLabel } from "../../utils/formatters";
import { ProgressBar, progressForVisit } from "../visits/VisitCalendar";

export function UserActivityDetail({ details, onVisit, onFollowUp, onOpenMovement }: { details: UserDetails; onVisit: (visit: Visit) => void; onFollowUp: (item: FollowUpRecord) => void; onOpenMovement: (userId: string) => void }) {
  type EmployeeDetailTab = "overview" | "visits" | "followups" | "clients" | "catalogs" | "attendance" | "locations" | "tasks" | "leave" | "conversations" | "activity";
  const [tab, setTab] = useState<EmployeeDetailTab>("overview");
  const user = details.user;
  const tabs: { id: EmployeeDetailTab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "visits", label: "Visits", count: details.visits.length },
    { id: "followups", label: "Follow-ups", count: details.followUps.length },
    { id: "clients", label: "Clients", count: details.clients.length },
    { id: "catalogs", label: "Catalogs", count: details.catalogs.length },
    { id: "attendance", label: "Attendance", count: details.attendance?.length ?? 0 },
    { id: "locations", label: "Movement", count: details.locations?.length ?? 0 },
    { id: "tasks", label: "Tasks", count: details.tasks?.length ?? 0 },
    { id: "leave", label: "Leave", count: details.leaveRequests?.length ?? 0 },
    { id: "conversations", label: "Chat", count: details.conversations?.length ?? 0 },
    { id: "activity", label: "Audit", count: details.activity.length },
  ];

  return <div className="employee-detail-workspace">
    <div className="detail-hero executive">
      <Avatar name={user.name} photoKey={user.photoKey} />
      <div>
        <h3>{user.name}</h3>
        <p>{user.employeeId} · {roleLabel(user.role)} · {user.designation || "Harrington team member"}</p>
        <div className="inline-pills"><StatusPill status={user.status} /><span>{user.department || "Operations"}</span><span>{user.territory}</span></div>
      </div>
      <button className="employee-movement-button" onClick={() => onOpenMovement(user.id)}><MapPinned size={17} />Open live movement</button>
    </div>
    <div className="detail-metrics rich">
      <SummaryItem label="Clients" value={details.stats.clients} />
      <SummaryItem label="All visits" value={details.stats.visits} />
      <SummaryItem label="Open tasks" value={details.stats.openTasks ?? 0} />
      <SummaryItem label="Attendance" value={details.stats.attendanceSessions ?? 0} />
      <SummaryItem label="Location points" value={details.stats.locationPoints ?? 0} />
      <SummaryItem label="Overdue" value={details.stats.overdueFollowUps} />
    </div>
    <div className="detail-tabs detail-tabs-scroll" role="tablist" aria-label="Employee detail sections">
      {tabs.map((item) => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>{item.label}{typeof item.count === "number" && <small>{item.count}</small>}</button>)}
    </div>

    {tab === "overview" && <div className="detail-grid expanded">
      <Detail label="Email" value={user.email} />
      <Detail label="Phone" value={user.phone} />
      <Detail label="Location" value={user.location} />
      <Detail label="Territory" value={user.territory} />
      <Detail label="Manager" value={user.manager ?? "Not assigned"} />
      <Detail label="Last active" value={user.lastActiveAt ? relativeTime(user.lastActiveAt) : "Not yet signed in"} />
      <Detail label="Department" value={user.department || "Not specified"} />
      <Detail label="Joined" value={formatDate(user.createdAt)} />
      <Detail label="Role key" value={(user as { roleKey?: string }).roleKey ?? user.role} />
      <Detail label="Open tasks" value={String(details.stats.openTasks ?? 0)} />
      <Detail label="Pending leave" value={String(details.stats.pendingLeave ?? 0)} />
      <Detail label="Conversations" value={String(details.stats.conversations ?? 0)} />
      <div className="detail bio-detail"><span>Professional bio</span><strong>{user.bio || "No profile bio added."}</strong></div>
    </div>}

    {tab === "visits" && <PaginatedCollection
      items={details.visits}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No visits"
      emptyBody="This employee has no recorded visits."
      renderItem={(visit) => <button className="detail-list-row" key={visit.id} onClick={() => onVisit(visit)}>
        <div>
          <strong>{visit.title || visit.clientName}</strong>
          <span>{visit.clientName} · {visit.purpose} · {visit.location}</span>
          <small className={`catalog-activity-label ${visit.catalogAction.toLowerCase()}`}>{visit.catalogAction === "DISTRIBUTED" ? `Catalog distributed${visit.catalogCode ? ` · ${visit.catalogCode}` : ""}` : visit.catalogAction === "PRESENTED" ? "Catalog presented" : "No catalog"}</small>
          <ProgressBar value={visit.progress ?? progressForVisit(visit.status)} />
        </div>
        <div><strong>{formatDate(visit.visitDate)}</strong><StatusPill status={visit.status} /></div>
      </button>}
    />}

    {tab === "followups" && <PaginatedCollection items={details.followUps} pageSize={5} pageSizes={[5, 10, 20]} emptyTitle="No follow-ups" emptyBody="This employee has no follow-up actions." renderItem={(item) => <button className={`detail-list-row ${item.overdue ? "overdue" : ""}`} key={item.id} onClick={() => onFollowUp(item)}><div><strong>{item.clientName}</strong><span>{item.action}</span></div><div><strong>{formatDate(item.dueDate)}</strong><StatusPill status={item.overdue && item.status === "OPEN" ? "OVERDUE" : item.status} /></div></button>} />}

    {tab === "clients" && <PaginatedCollection
      items={details.clients}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No clients"
      emptyBody="No clients are assigned to this employee."
      renderItem={(client) => <details className="detail-list-expandable" key={client.id}>
        <summary className="detail-list-row static">
          <div><strong>{client.businessName}</strong><span>{client.businessType || normalizedClientType(client.clientType)} · {normalizedClientType(client.clientType)} · {client.location}</span></div>
          <div><strong>{client.catalogCode ?? "No catalog"}</strong><StatusPill status={client.status} /></div>
        </summary>
        <div className="expanded-record-data"><Detail label="Contact" value={client.contactName} /><Detail label="Designation" value={client.contactDesignation || "Not provided"} /><Detail label="Phone" value={client.phone} /><Detail label="Email" value={client.email} /><Detail label="Website" value={client.website || "Not provided"} /><div className="detail bio-detail"><span>Address</span><strong>{client.address}</strong></div><div className="detail bio-detail"><span>Notes</span><strong>{client.notes || "No notes"}</strong></div></div>
      </details>}
    />}

    {tab === "catalogs" && <PaginatedCollection
      items={details.catalogs}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No catalog activity"
      emptyBody="No catalog distributions are linked to this employee."
      renderItem={(catalog) => <div className="detail-list-row static" key={catalog.id}>
        <div><strong>{catalog.clientName}</strong><span>{catalog.reference} · {catalog.catalogType} · {catalog.distributionSource === "CLIENT_VISIT" ? "client visit" : "legacy workflow"}</span></div>
        <div><strong>{catalog.catalogCode ?? formatDate(catalog.createdAt)}</strong><StatusPill status={catalog.status} /></div>
      </div>}
    />}

    {tab === "attendance" && <PaginatedCollection
      items={details.attendance ?? []}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No attendance records"
      emptyBody="Attendance appears after the employee checks in."
      renderItem={(item) => <div className="detail-list-row static" key={item.id}><div><strong>{formatDate(item.date)}</strong><span>{formatDateTime(item.checkInTime)} → {item.checkOutTime ? formatDateTime(item.checkOutTime) : "Open session"}</span><small>GPS accuracy: ±{Math.round(item.checkInLocation.accuracy)}m</small></div><div><strong>{Math.floor(item.workingDurationMinutes / 60)}h {item.workingDurationMinutes % 60}m</strong><StatusPill status={item.status} /></div></div>}
    />}

    {tab === "locations" && <><section className="employee-movement-callout"><span><Route size={20} /></span><div><strong>Interactive movement workspace</strong><p>Open this employee beside the full live team map to review current position, validated route and checkpoint timeline.</p></div><button className="primary-button" onClick={() => onOpenMovement(user.id)}>Open movement map</button></section><PaginatedCollection items={details.locations ?? []} pageSize={10} pageSizes={[10, 20, 50]} emptyTitle="No movement history" emptyBody="Approved map points appear after check-in or field activity." renderItem={(item) => <div className="detail-list-row static" key={item.id}><div><strong>{item.source.replaceAll("_", " ")}</strong><span>{item.latitude.toFixed(6)}, {item.longitude.toFixed(6)}</span><small>{formatDateTime(item.capturedAt)}</small></div><div><strong>±{Math.round(item.accuracy)}m</strong><a className="text-button" href={`https://www.openstreetmap.org/?mlat=${item.latitude}&mlon=${item.longitude}#map=17/${item.latitude}/${item.longitude}`} target="_blank" rel="noreferrer">Map ↗</a></div></div>} /></>}

    {tab === "tasks" && <PaginatedCollection
      items={details.tasks ?? []}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No tasks"
      emptyBody="No assigned or created tasks are linked to this employee."
      renderItem={(item) => <div className="detail-list-row static" key={item.id}><div><strong>{item.title}</strong><span>{item.description || "No task description"}</span><ProgressBar value={item.progress} /></div><div><strong>{item.dueDate ? formatDate(item.dueDate) : "No due date"}</strong><StatusPill status={item.status} /></div></div>}
    />}

    {tab === "leave" && <PaginatedCollection
      items={details.leaveRequests ?? []}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No leave requests"
      emptyBody="No leave activity is linked to this employee."
      renderItem={(item) => <div className="detail-list-row static" key={item.id}><div><strong>{item.type.replaceAll("_", " ")}</strong><span>{formatDate(item.startDate)} → {formatDate(item.endDate)}</span><small>{item.reason}</small></div><div><strong>{formatDate(item.createdAt)}</strong><StatusPill status={item.status} /></div></div>}
    />}

    {tab === "conversations" && <PaginatedCollection
      items={details.conversations ?? []}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No conversations"
      emptyBody="No authorized conversation membership is available."
      renderItem={(item) => <div className="detail-list-row static" key={item.id}><div><strong>{item.name || `${item.type} conversation`}</strong><span>{item.type} · joined {item.joinedAt ? formatDate(item.joinedAt) : "date unavailable"}</span></div><div><strong>{item.lastMessageAt ? relativeTime(item.lastMessageAt) : "No messages"}</strong><StatusPill status={item.isActive ? "ACTIVE" : "INACTIVE"} /></div></div>}
    />}

    {tab === "activity" && <PaginatedCollection items={details.activity} pageSize={5} pageSizes={[5, 10, 20]} emptyTitle="No audit activity" emptyBody="No activity records are available." renderItem={(item) => <div className="detail-list-row static" key={item.id}><div><strong>{item.action.replaceAll("_", " ")}</strong><span>{item.detail}</span></div><div><strong>{relativeTime(item.createdAt)}</strong></div></div>} />}
  </div>;
}
