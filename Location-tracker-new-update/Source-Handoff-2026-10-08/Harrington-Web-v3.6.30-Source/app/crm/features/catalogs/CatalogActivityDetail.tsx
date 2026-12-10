"use client";

import type { CatalogDetails } from "../../types";
import { normalizedClientType } from "../../constants";
import { PaginatedCollection } from "../../components/list-controls";
import { Detail, PanelHeader, StatusPill, SummaryItem } from "../../components/primitives";
import { formatDate, formatDateTime, relativeTime, roleLabel } from "../../utils/formatters";

export function CatalogActivityDetail({ details }: { details: CatalogDetails }) {
  const request = details.request;
  return <div className="employee-detail-workspace catalog-detail-workspace">
    <div className="detail-hero catalog"><div className="detail-company-mark catalog-mark">1</div><div><p className="eyebrow">ONE CLIENT · ONE CATALOG</p><h3>{request.reference}</h3><p>{details.client?.businessName ?? "Unknown client"} · {request.catalogType}</p><div className="inline-pills"><StatusPill status={request.status} /><span>{request.distributionSource === "CLIENT_VISIT" ? "Distributed from visit" : "Legacy catalog workflow"}</span><span>{details.requester?.name ?? "Unknown requester"}</span><span>{formatDate(request.createdAt)}</span></div></div></div>
    <div className="detail-metrics rich"><SummaryItem label="Issuances" value={details.issuances.length} /><SummaryItem label="Related visits" value={details.relatedVisits.length} /><SummaryItem label="Active allocation" value={details.allocation ? 1 : 0} /><SummaryItem label="Replacement" value={details.issuances.some((item) => item.isReplacement) ? 1 : 0} /></div>

    <section className="detail-section">
      <PanelHeader eyebrow="DISTRIBUTION RECORD" title="Request and allocation details" />
      <div className="detail-grid expanded">
        <Detail label="Purpose" value={request.purpose} />
        <Detail label="Distribution source" value={request.distributionSource === "CLIENT_VISIT" ? "Client visit record" : "Legacy catalog application"} />
        <Detail label="Source visit" value={request.visitId ? "Linked visit available" : "No source visit"} />
        <Detail label="Requester" value={details.requester ? `${details.requester.name} · ${roleLabel(details.requester.role)}` : "Unknown"} />
        <Detail label="Resolved" value={request.resolvedAt ? formatDate(request.resolvedAt) : "Pending decision"} />
        <Detail label="Current catalog" value={details.allocation?.catalogCode ?? "Not allocated"} />
        <Detail label="Allocated at" value={details.allocation ? formatDateTime(details.allocation.allocatedAt) : "Not allocated"} />
        <Detail label="Last allocation update" value={details.allocation ? formatDateTime(details.allocation.updatedAt) : "Not available"} />
        {request.duplicateReason && <div className="detail bio-detail warning-detail"><span>Duplicate-control reason</span><strong>{request.duplicateReason}</strong></div>}
        {request.resolutionNote && <div className="detail bio-detail"><span>Decision note</span><strong>{request.resolutionNote}</strong></div>}
      </div>
    </section>

    <section className="detail-section">
      <PanelHeader eyebrow="CLIENT PROFILE" title={details.client?.businessName ?? "Client unavailable"} />
      <div className="detail-grid expanded">
        <Detail label="Contact person" value={details.client?.contactName ?? "Unknown"} />
        <Detail label="Designation" value={details.client?.contactDesignation || "Not provided"} />
        <Detail label="Phone" value={details.client?.phone ?? "Unknown"} />
        <Detail label="Email" value={details.client?.email ?? "Unknown"} />
        <Detail label="Business type" value={details.client?.businessType || "Not provided"} />
        <Detail label="Client type" value={details.client ? normalizedClientType(details.client.clientType) : "Not provided"} />
        <Detail label="Location" value={details.client?.location ?? "Not available"} />
        <Detail label="Website" value={details.client?.website || "Not provided"} />
        <div className="detail bio-detail"><span>Address</span><strong>{details.client?.address ?? "Not available"}</strong></div>
      </div>
    </section>

    <div className="detail-section-grid">
      <section>
        <PanelHeader eyebrow="ISSUANCE HISTORY" title="Protected allocation trail" />
        <PaginatedCollection
          items={details.issuances}
          pageSize={5}
          pageSizes={[5, 10, 20]}
          emptyTitle="No issuance"
          emptyBody="No catalog has been allocated from this record."
          renderItem={(item) => <details className="detail-list-expandable" key={item.id}>
            <summary className="detail-list-row static"><div><strong>{item.catalogCode}</strong><span>{item.isReplacement ? "Controlled replacement" : "Original issuance"} · {item.issuedBy}</span></div><div><strong>{formatDate(item.issuedAt)}</strong><StatusPill status={item.status} /></div></summary>
            <div className="expanded-record-data"><Detail label="Receiver" value={item.receiverName || "Not recorded"} /><Detail label="Source visit" value={item.visitId ? "Linked" : "Legacy / not linked"} /><div className="detail bio-detail"><span>Distribution note</span><strong>{item.distributionNote || "No note recorded."}</strong></div><div className="detail bio-detail"><span>Replacement reason</span><strong>{item.replacementReason || "Not a replacement."}</strong></div></div>
          </details>}
        />
      </section>
      <section>
        <PanelHeader eyebrow="RELATED FIELD ACTIVITY" title="Client visit context" />
        <PaginatedCollection
          items={details.relatedVisits}
          pageSize={5}
          pageSizes={[5, 10, 20]}
          emptyTitle="No related visits"
          emptyBody="No recent visits are linked to this client."
          renderItem={(item) => <div className="detail-list-row static" key={item.id}><div><strong>{item.title}</strong><span>{item.userName} · {item.purpose}</span><small className={`catalog-activity-label ${item.catalogAction.toLowerCase()}`}>{item.catalogAction === "DISTRIBUTED" ? `Distributed${item.catalogCode ? ` · ${item.catalogCode}` : ""}` : item.catalogAction === "PRESENTED" ? "Presented" : "No catalog"}</small></div><div><strong>{formatDate(item.visitDate)}</strong><StatusPill status={item.status} /></div></div>}
        />
      </section>
    </div>
    <PanelHeader eyebrow="AUDIT TIMELINE" title="Decision and activity history" /><Timeline items={details.activity} />
  </div>;
}

export function Timeline({ items }: { items: { id: string; action: string; detail: string; actorName: string; createdAt: string }[] }) {
  return <PaginatedCollection items={items} pageSize={5} pageSizes={[5, 10, 20]} className="timeline" emptyTitle="No audit activity" emptyBody="No related audit events are available." renderItem={(item) => <article key={item.id}><span className="timeline-dot" /><div><strong>{item.action.replaceAll("_", " ")}</strong><p>{item.detail}</p><small>{item.actorName} · {relativeTime(item.createdAt)}</small></div></article>} />;
}


