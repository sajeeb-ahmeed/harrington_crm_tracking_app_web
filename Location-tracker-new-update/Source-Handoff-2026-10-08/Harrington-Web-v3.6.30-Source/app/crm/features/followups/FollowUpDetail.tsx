"use client";

import type { FollowUpRecord } from "../../types";
import { Detail, StatusPill } from "../../components/primitives";
import { formatDate, roleLabel } from "../../utils/formatters";

export function FollowUpDetail({ item, onUpdate }: { item: FollowUpRecord; onUpdate: (item: FollowUpRecord, status: "COMPLETED" | "CANCELLED") => void }) {
  return <div className="record-detail"><div className="record-detail-head"><div><p className="eyebrow">FOLLOW-UP ACTION</p><h3>{item.clientName}</h3><p>{item.action}</p></div><StatusPill status={item.overdue && item.status === "OPEN" ? "OVERDUE" : item.status} /></div><div className="detail-grid"><Detail label="Owner" value={`${item.userName} · ${roleLabel(item.userRole)}`} /><Detail label="Due date" value={formatDate(item.dueDate)} /><Detail label="Visit date" value={formatDate(item.visitDate)} /><Detail label="Visit purpose" value={item.purpose} /><Detail label="Outcome" value={item.outcome} /><Detail label="Location" value={item.location} /><Detail label="Products" value={item.products} /><Detail label="Completion" value={item.completedAt ? formatDate(item.completedAt) : "Pending"} /></div><div className="detail bio-detail"><span>Visit notes</span><strong>{item.notes || "No visit notes."}</strong></div>{item.completionNote && <div className="detail bio-detail"><span>Completion note</span><strong>{item.completionNote}</strong></div>}{item.status === "OPEN" && <div className="record-actions"><button className="primary-button" onClick={() => onUpdate(item, "COMPLETED")}>Mark complete</button><button className="secondary-button" onClick={() => onUpdate(item, "CANCELLED")}>Cancel follow-up</button></div>}</div>;
}

