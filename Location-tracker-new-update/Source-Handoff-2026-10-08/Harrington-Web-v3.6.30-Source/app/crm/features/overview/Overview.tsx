"use client";

import {
  Building2,
  CalendarCheck2,
  CircleAlert,
  UsersRound,
} from "lucide-react";
import type { CatalogRecord, Dashboard, View } from "../../types";
import type { Api } from "../../enterprise";
import { groupActivities } from "../../components/list-controls";
import {
  Avatar,
  EmptyState,
  PanelHeader,
  StatCard,
  StatusPill,
  TeamTable,
  UpcomingList,
} from "../../components/primitives";
import { firstName, formatLongDate, relativeTime, shortDay, shortTrendDate } from "../../utils/formatters";
import { DashboardLiveMap } from "./DashboardLiveMap";
import { operationalIssueCount, operationalIssueDestination } from "@/lib/domain/operational-issues";

export function Overview({ dashboard, api, onNavigate, onNewClient, onNewVisit, onOpenCatalog }: { dashboard: Dashboard; api: Api; onNavigate: (view: View) => void; onNewClient: () => void; onNewVisit: () => void; onOpenCatalog: (record: CatalogRecord) => void }) {
  const sales = dashboard.actor.role === "SALES_USER";
  const superAdmin = dashboard.actor.role === "SUPER_ADMIN";
  const issueCounts = {
    overdueTasks: dashboard.stats.overdueTasks,
    overdueFollowUps: dashboard.stats.overdueFollowUps,
    blockedRequests: dashboard.stats.blockedRequests,
  };
  const totalIssues = dashboard.stats.operationalIssues ?? operationalIssueCount(issueCounts);
  const issueDestination: View = operationalIssueDestination(issueCounts);
  const completionRate = dashboard.stats.visitsMonth > 0 ? Math.round((dashboard.stats.completedVisits / dashboard.stats.visitsMonth) * 100) : 0;
  const groupedActivities = groupActivities(dashboard.activities).slice(0, 7);
  const statCards = sales
    ? [
        { label: "My clients", value: dashboard.stats.clients, note: "Active assigned portfolio", comparison: `${dashboard.stats.visitsMonth} visits this month`, tone: "navy", view: "clients" as View, icon: <Building2 size={21} /> },
        { label: "Completed visits", value: dashboard.stats.completedVisits, note: `${completionRate}% monthly completion`, comparison: `${dashboard.stats.plannedVisits} still planned`, tone: "green", view: "visits" as View, icon: <CalendarCheck2 size={21} /> },
        { label: "Catalogs issued", value: dashboard.stats.catalogsIssued, note: "Allocated to assigned clients", comparison: `${dashboard.stats.blockedRequests} exception${dashboard.stats.blockedRequests === 1 ? "" : "s"}`, tone: "gold", view: "catalogs" as View, icon: <UsersRound size={21} /> },
        { label: "Overdue follow-ups", value: dashboard.stats.overdueFollowUps, note: `${dashboard.stats.followUpsDue} actions due soon`, comparison: dashboard.stats.overdueFollowUps > 0 ? "Immediate review required" : "No overdue action", tone: dashboard.stats.overdueFollowUps > 0 ? "red" : "green", view: "followups" as View, icon: <CircleAlert size={21} /> },
      ]
    : superAdmin
      ? [
          { label: "Active team", value: dashboard.stats.activeUsers, note: `${dashboard.stats.superAdminUsers} super admin · ${dashboard.stats.adminUsers} admin · ${dashboard.stats.salesUsers} sales`, tone: "navy", view: "users" as View, icon: <UsersRound size={21} /> },
          { label: "Client records", value: dashboard.stats.clients, note: `${dashboard.stats.catalogsIssued} catalog allocations`, tone: "green", view: "clients" as View, icon: <Building2 size={21} /> },
          { label: "Visits this month", value: dashboard.stats.visitsMonth, note: `${dashboard.stats.completedVisits} completed (${completionRate}%)`, comparison: `${dashboard.stats.plannedVisits} planned`, tone: "gold", view: "visits" as View, icon: <CalendarCheck2 size={21} /> },
          { label: "Open issues", value: totalIssues, note: `${dashboard.stats.overdueTasks} overdue tasks · ${dashboard.stats.blockedRequests} catalog exceptions`, comparison: `${dashboard.stats.overdueFollowUps} overdue follow-ups`, tone: totalIssues > 0 ? "red" : "green", view: issueDestination, icon: <CircleAlert size={21} /> },
        ]
      : [
          { label: "Active sales team", value: dashboard.stats.salesUsers, note: "Managed field users", comparison: `${dashboard.stats.adminUsers} operational admin`, tone: "navy", view: "users" as View, icon: <UsersRound size={21} /> },
          { label: "Client records", value: dashboard.stats.clients, note: "Active client portfolio", comparison: `${dashboard.stats.catalogsIssued} catalog allocations`, tone: "green", view: "clients" as View, icon: <Building2 size={21} /> },
          { label: "Visits this month", value: dashboard.stats.visitsMonth, note: `${completionRate}% completed`, comparison: `${dashboard.stats.plannedVisits} planned visits`, tone: "gold", view: "visits" as View, icon: <CalendarCheck2 size={21} /> },
          { label: "Attention required", value: dashboard.stats.blockedRequests + dashboard.stats.followUpsDue, note: `${dashboard.stats.blockedRequests} catalog · ${dashboard.stats.followUpsDue} follow-up`, comparison: dashboard.stats.overdueFollowUps > 0 ? `${dashboard.stats.overdueFollowUps} overdue` : "No overdue actions", tone: dashboard.stats.overdueFollowUps > 0 ? "red" : "gold", view: dashboard.stats.followUpsDue > 0 ? "followups" as View : "catalogs" as View, icon: <CircleAlert size={21} /> },
        ];
  const trendMaximum = Math.max(
    ...dashboard.trend.flatMap((item) => [Number(item.completed), Number(item.planned)]),
    1,
  );
  const weeklyVisits = dashboard.trend.reduce(
    (sum, item) => sum + Number(item.completed) + Number(item.planned),
    0,
  );
  return (
    <div className="page-stack">
      <section className="operations-hero">
        <div className="operations-hero-copy">
          <div className="live-orbit"><i /><span>LIVE FIELD OPERATIONS</span></div>
          <p className="eyebrow">{formatLongDate(new Date())}</p>
          <h2>{sales ? `Good morning, ${firstName(dashboard.actor.name)}.` : superAdmin ? "Executive field command." : "Operations at a glance"}</h2>
          <p>{sales ? `Your field day is synchronized. Profile ${dashboard.stats.profileCompletion}% complete.` : superAdmin ? "Review field execution, catalog exceptions, follow-ups, and team accountability from one calm operational workspace." : "Monitor field coverage, catalog control, and Sales User execution from a single workspace."}</p>
          <div className="hero-meta" aria-label="Current operations summary"><span><b>{dashboard.stats.visitsMonth}</b> visits this month</span><span><b>{dashboard.stats.completedVisits}</b> completed</span><span><b>{dashboard.stats.followUpsDue}</b> follow-ups due</span></div>
        </div>
        <div className="operations-hero-actions">
          <div className={`hero-signal ${totalIssues > 0 ? "needs-review" : "clear"}`}>
            <span>Open operational issues</span>
            <strong>{totalIssues}</strong>
            <small>{dashboard.stats.overdueTasks} overdue tasks · {dashboard.stats.blockedRequests} catalog exceptions · {dashboard.stats.overdueFollowUps} overdue follow-ups</small>
            <button className="hero-review-link" onClick={() => onNavigate(issueDestination)}>{totalIssues > 0 ? "Review open issues →" : "Review operations →"}</button>
          </div>
          <div className="quick-actions"><button data-testid="new-visit" className="secondary-button" onClick={onNewVisit}>Log visit</button><button data-testid="new-client" className="primary-button" onClick={onNewClient}>Create client</button></div>
        </div>
      </section>
      <section className="stats-grid" aria-label="Key performance indicators">
        {statCards.map((card) => <StatCard key={card.label} {...card} onClick={() => onNavigate(card.view)} />)}
      </section>
      <section className="enterprise-snapshot" aria-label="Current operational data">
        <button onClick={() => onNavigate("attendance")}><span>Checked in now</span><strong>{dashboard.stats.activeAttendance}</strong><small>Open attendance sessions</small></button>
        <button onClick={() => onNavigate("locations")}><span>Recently tracked</span><strong>{dashboard.stats.trackedEmployees}</strong><small>Location updates in 15 minutes</small></button>
        <button onClick={() => onNavigate("tasks")}><span>Overdue tasks</span><strong>{dashboard.stats.overdueTasks}</strong><small>{dashboard.stats.overdueTasks > 0 ? "Requires ownership review" : "No overdue work"}</small></button>
        <button onClick={() => onNavigate("notifications")}><span>Unread alerts</span><strong>{dashboard.stats.unreadNotifications}</strong><small>Personal operational inbox</small></button>
        <button onClick={() => onNavigate("hr")}><span>Pending leave</span><strong>{dashboard.stats.pendingLeave}</strong><small>{dashboard.actor.permissions.includes("hr.manage") ? "Awaiting HR decision" : "Your pending requests"}</small></button>
      </section>
      <section className="dashboard-grid dashboard-analytics-grid">
        <div className="panel trend-panel dashboard-trend-panel motion-panel">
          <PanelHeader
            eyebrow="FIELD ACTIVITY"
            title="Visits — last 7 days"
            action={<label className="chart-period"><span className="sr-only">Chart interval</span><select aria-label="Chart interval" defaultValue="DAILY"><option value="DAILY">Daily</option></select></label>}
          />
          <div className="trend-summary-row">
            <div className="chart-legend" aria-label="Visit status legend">
              <span><i className="completed" />Completed</span>
              <span><i className="planned" />Planned</span>
            </div>
            <div className="trend-period-total"><strong>{weeklyVisits}</strong><span>completed or planned visits</span></div>
          </div>
          <div className="bar-chart dashboard-bar-chart grouped-bar-chart" aria-label="Completed and planned visits by day over the last seven days">
            {dashboard.trend.map((item) => {
              const completedHeight = Math.max(5, (Number(item.completed) / trendMaximum) * 100);
              const plannedHeight = Math.max(5, (Number(item.planned) / trendMaximum) * 100);
              return (
                <div className="bar-column" key={item.day}>
                  <div className="grouped-bars">
                    <div className="grouped-bar completed"><span style={{ bottom: `calc(${completedHeight}% + 4px)` }}>{item.completed}</span><i style={{ height: `${completedHeight}%` }} /></div>
                    <div className="grouped-bar planned"><span style={{ bottom: `calc(${plannedHeight}% + 4px)` }}>{item.planned}</span><i style={{ height: `${plannedHeight}%` }} /></div>
                  </div>
                  <small><span>{shortDay(item.day)}</span><em>{shortTrendDate(item.day)}</em></small>
                </div>
              );
            })}
          </div>
          <div className="chart-footer"><button className="text-button" onClick={() => onNavigate("visits")}>View all visits →</button></div>
        </div>
        <div className="panel attention-panel dashboard-attention-panel motion-panel delay-1">
          <PanelHeader eyebrow="ACTION QUEUE" title={sales ? "My next actions" : "Operational review queue"} action={<button className="text-button" onClick={() => onNavigate(totalIssues > 0 ? issueDestination : dashboard.stats.followUpsDue > 0 ? "followups" : "catalogs")}>Full queue →</button>} />
          {(dashboard.overdueTaskAttention ?? []).map((task) => <button className="queue-row critical" key={`task-${task.id}`} onClick={() => onNavigate("tasks")}><span className="queue-severity">Overdue</span><div><strong>{task.title}</strong><p>Priority: {task.priority.toLowerCase()} · Progress: {task.progress}%</p><small>Due {task.dueDate ? relativeTime(task.dueDate) : "date unavailable"} · Next: Review task ownership</small></div><span className="queue-action">Review →</span></button>)}
          {dashboard.stats.followUpsDue > 0 && <button className={`queue-row ${dashboard.stats.overdueFollowUps > 0 ? "critical" : "medium"}`} onClick={() => onNavigate("followups")}><span className="queue-severity">{dashboard.stats.overdueFollowUps > 0 ? "Critical" : "Due soon"}</span><div><strong>Follow-up actions</strong><p>Owner: field team · Age: {dashboard.stats.overdueFollowUps > 0 ? "overdue" : "due soon"}</p><small>SLA: {dashboard.stats.overdueFollowUps > 0 ? "Breached — act now" : "Due within 24h"} · Next: Review follow-ups</small></div><span className="queue-action">Review →</span></button>}
          {dashboard.attention.length === 0 && (dashboard.overdueTaskAttention ?? []).length === 0 ? <EmptyState compact title={dashboard.stats.followUpsDue > 0 ? "Catalog queue clear" : "All operational queues clear"} body={dashboard.stats.followUpsDue > 0 ? "No catalog exceptions. Follow-up actions still need attention." : "There are no overdue tasks, blocked catalog requests, or overdue follow-ups."} /> : dashboard.attention.length > 0 ? (
            <div className="attention-list">{dashboard.attention.slice(0, 4).map((item) => <button className={`queue-row ${item.status === "BLOCKED" ? "critical" : "medium"}`} key={item.id} onClick={() => onOpenCatalog(item)}><span className="queue-severity">{item.status === "BLOCKED" ? "Critical" : "Review"}</span><div><strong>{item.clientName}</strong><p>Owner: {item.requestedBy} · Age: {relativeTime(item.createdAt)}</p><small>SLA: {item.status === "BLOCKED" ? "Breached — immediate review" : "Review within 24h"} · Next: Resolve exception</small></div><StatusPill status={item.status} /><span className="queue-action">Review →</span></button>)}</div>
          ) : null}
          <div className="queue-footer">
            <button className="primary-button" onClick={onNewVisit}>Record visit</button>
            <button className="text-button" onClick={() => onNavigate("followups")}>Follow-up task →</button>
          </div>
        </div>
      </section>
      <section className="panel live-location-panel dashboard-map-panel motion-panel">
        <PanelHeader eyebrow="FIELD COVERAGE" title="Live employee location" action={<button className="text-button" onClick={() => onNavigate("locations")}>Full map →</button>} />
        <DashboardLiveMap
          api={api}
          enabled={dashboard.actor.permissions.includes("location.view")}
          onOpenLocations={() => onNavigate("locations")}
        />
      </section>
      <section className="dashboard-grid lower dashboard-current-data">
        <div className="panel">
          <PanelHeader
            eyebrow={sales ? "MY SCHEDULE" : "TEAM PERFORMANCE"}
            title={sales ? "Upcoming visits" : "Current representative activity"}
            action={<button className="text-button" onClick={() => onNavigate(sales ? "visits" : "users")}>Full view →</button>}
          />
          {sales
            ? dashboard.upcoming.length > 0
              ? <UpcomingList visits={dashboard.upcoming} />
              : <EmptyState compact title="No upcoming visits" body="Scheduled visits will appear here." />
            : dashboard.team.length > 0
              ? <TeamTable team={dashboard.team} />
              : <EmptyState compact title="No representative data" body="Authorized team performance will appear here." />}
        </div>
        <div className="panel">
          <PanelHeader eyebrow="RECENT ACTIVITY" title="Current operational updates" action={<button className="text-button" onClick={() => onNavigate("audit")}>Audit log →</button>} />
          {groupedActivities.length > 0 ? (
            <div className="activity-list">
              {groupedActivities.map((activity) => (
                <div className="activity-item" key={activity.id}>
                  <Avatar name={activity.actorName} small />
                  <div>
                    <p><strong>{activity.actorName}</strong> {activity.detail.charAt(0).toLowerCase() + activity.detail.slice(1)}</p>
                    <small>{relativeTime(activity.createdAt)}</small>
                  </div>
                  {activity.count > 1 && <span className="activity-count">×{activity.count}</span>}
                </div>
              ))}
            </div>
          ) : <EmptyState compact title="No recent activity" body="New operational events will appear here." />}
        </div>
      </section>
      <footer className="dashboard-freshness">
        <span>Updated {relativeTime(dashboard.generatedAt ?? new Date().toISOString())}</span>
        <span>All times shown in Bangladesh local time</span>
      </footer>
    </div>
  );
}
