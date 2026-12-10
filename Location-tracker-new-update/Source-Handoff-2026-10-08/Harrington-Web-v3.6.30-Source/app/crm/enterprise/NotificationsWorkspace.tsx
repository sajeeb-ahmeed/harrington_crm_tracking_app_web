"use client";

import { Bell, Plus } from "lucide-react";
import type { FormEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import type { EnterprisePagination as Pagination, ModuleProps } from "./contracts";
import { dateTime, DetailDrawer, DetailGrid, has, PageShell, Pager, StatePanel, StatusBadge, useDeferredLoad } from "./shared";

export function NotificationsWorkspace({ actor, api, notify }: ModuleProps) {
  type Item = { id: string; title: string; message: string; type: string; priority?: string; actionUrl?: string | null; readAt: string | null; createdAt: string };
  const [items, setItems] = useState<Item[]>([]);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [unread, setUnread] = useState(0);
  const [selected, setSelected] = useState<Item | null>(null);
  const [composer, setComposer] = useState(false);
  const [audienceRole, setAudienceRole] = useState("ALL_AUTHORIZED");
  const [audienceCount, setAudienceCount] = useState<number | null>(null);
  const [audienceConfirmed, setAudienceConfirmed] = useState(false);
  const canManage = has(actor, "notifications.manage");
  const load = useCallback(async (page = 1) => {
    const { response, data } = await api(`/api/notifications?page=${page}&limit=20`);
    if (!response.ok) return notify("error", String(data.error || "Could not load notifications."));
    setItems((data.notifications as Item[]) || []);
    setUnread(Number(data.unread || 0));
    setPagination(data.pagination as Pagination);
  }, [api, notify]);
  useDeferredLoad(load);
  useEffect(() => {
    if (!composer) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api(`/api/notifications?mode=audience-preview&audienceRole=${encodeURIComponent(audienceRole)}`)
        .then(({ response, data }) => {
          if (cancelled) return;
          setAudienceCount(response.ok ? Number(data.recipients || 0) : 0);
        })
        .catch(() => {
          if (!cancelled) setAudienceCount(0);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, audienceRole, composer]);
  const mark = async (id?: string, all = false) => {
    const { response, data } = await api("/api/notifications", { method: "PATCH", body: JSON.stringify(all ? { all: true } : { id }) });
    if (!response.ok) return notify("error", String(data.error || "Could not update notification."));
    await load(pagination.page);
  };
  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form).entries());
    const allowedPaths = new Set(["", "/?view=tasks", "/?view=clients", "/?view=visits", "/?view=followups", "/?view=catalogs", "/?view=notifications"]);
    if (!allowedPaths.has(String(payload.actionUrl || ""))) return notify("error", "Select a valid internal CRM destination.");
    const { response, data } = await api("/api/notifications", { method: "POST", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error || "Could not send notification."));
    notify("success", `Operational notice sent to ${Number(data.recipients || 0)} authorized employee(s).`);
    setComposer(false);
    form.reset();
    await load(1);
  };
  return <PageShell
    title="Notifications"
    description="Operational alerts, task assignments, decisions, and direct actions."
    icon={<Bell size={22} />}
    actions={<>{unread > 0 && <button className="secondary-button" onClick={() => void mark(undefined, true)}>Mark all read</button>}{canManage && <button className="primary-button" onClick={() => { setAudienceRole("ALL_AUTHORIZED"); setAudienceCount(null); setAudienceConfirmed(false); setComposer(true); }}><Plus size={16} />New notice</button>}</>}
  >
    <div className="enterprise-panel notification-list">{items.length ? items.map((item) => <button className={`notification-row ${item.readAt ? "" : "unread"}`} key={item.id} onClick={() => { setSelected(item); if (!item.readAt) void mark(item.id); }}><span className={`notification-signal ${item.priority === "CRITICAL" ? "critical" : ""}`} /><span><strong>{item.title}</strong><p>{item.message}</p><small>{item.type.replaceAll("_", " ")} · {dateTime(item.createdAt)}</small></span><StatusBadge value={item.readAt ? "READ" : "NEW"} /></button>) : <StatePanel title="You are up to date" detail="New operational notifications will appear here." />}<Pager pagination={pagination} onPage={(page) => void load(page)} /></div>
    {selected && <DetailDrawer title={selected.title} subtitle={dateTime(selected.createdAt)} onClose={() => setSelected(null)}><DetailGrid rows={[["Type", selected.type], ["Priority", selected.priority || "MEDIUM"], ["Status", selected.readAt ? "READ" : "NEW"]]} /><p className="detail-prose">{selected.message}</p>{selected.actionUrl && <a className="primary-button inline-action" href={selected.actionUrl}>Open related record</a>}</DetailDrawer>}
    {composer && <DetailDrawer title="Create operational notification" subtitle="Recipients are restricted to your authorized employee scope." onClose={() => setComposer(false)}><form className="enterprise-form drawer-form" onSubmit={create}><label>Title<input name="title" maxLength={180} required /></label><label>Message<textarea name="message" rows={6} maxLength={1000} required /></label><div className="form-two"><label>Priority<select name="priority"><option>MEDIUM</option><option>HIGH</option><option>CRITICAL</option><option>LOW</option></select></label><label>Audience<select name="audienceRole" value={audienceRole} onChange={(event) => { setAudienceRole(event.target.value); setAudienceCount(null); setAudienceConfirmed(false); }}><option value="ALL_AUTHORIZED">All authorized employees</option><option value="SALES_USER">Sales Users</option><option value="SALES_MANAGER">Sales Managers</option><option value="HR">HR</option><option value="ADMIN">Admins</option><option value="ACCOUNTS">Accounts</option></select></label></div><div className="audience-preview" aria-live="polite"><span><Bell size={18} aria-hidden="true" /></span><div><strong>{audienceCount == null ? "Checking recipient scope…" : `${audienceCount} authorized recipient${audienceCount === 1 ? "" : "s"}`}</strong><small>Only active employees within your permitted scope will receive this notice.</small></div></div><label>Related destination<select name="actionUrl" defaultValue=""><option value="">No action link</option><option value="/?view=tasks">Tasks</option><option value="/?view=clients">Clients</option><option value="/?view=visits">Visits</option><option value="/?view=followups">Follow-ups</option><option value="/?view=catalogs">Catalog exceptions</option><option value="/?view=notifications">Notifications</option></select><small className="field-helper">Only approved internal CRM destinations can be attached.</small></label><label className="audience-confirmation"><input type="checkbox" checked={audienceConfirmed} onChange={(event) => setAudienceConfirmed(event.target.checked)} required /><span>I confirm this notice should be sent to the audience shown above.</span></label><div className="drawer-form-footer"><span>Review the audience and message before sending.</span><div><button className="secondary-button" type="button" onClick={() => setComposer(false)}>Cancel</button><button className="primary-button" type="submit" disabled={!audienceConfirmed || !audienceCount}>Send notification</button></div></div></form></DetailDrawer>}
  </PageShell>;
}
