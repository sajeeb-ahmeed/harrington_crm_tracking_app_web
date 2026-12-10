"use client";

import { useState } from "react";
import { initials } from "@/lib/display";
import type { ClientDetails, Visit } from "../../types";
import { normalizedClientType } from "../../constants";
import { PaginatedCollection } from "../../components/list-controls";
import { Detail, StatusPill, SummaryItem } from "../../components/primitives";
import { formatDate } from "../../utils/formatters";
import { ProgressBar, progressForVisit } from "../visits/VisitCalendar";
import { Timeline } from "../catalogs/CatalogActivityDetail";

export function ClientActivityDetail({ details, onVisit, onCatalog }: { details: ClientDetails; onVisit: (visit: Visit) => void; onCatalog: (record: ClientDetails["catalogs"][number]) => void }) {
  const [tab, setTab] = useState<"overview" | "visits" | "catalogs" | "activity">("overview");
  const client = details.client;
  return <div className="employee-detail-workspace client-detail-workspace">
    <div className="detail-hero client">
      <div className="detail-company-mark">{initials(client.businessName)}</div>
      <div>
        <p className="eyebrow">CANONICAL CLIENT RECORD</p>
        <h3>{client.businessName}</h3>
        <p>{client.businessType || normalizedClientType(client.clientType)} · {normalizedClientType(client.clientType)} · {client.location} · owned by {client.ownerName}</p>
        <div className="inline-pills">
          <StatusPill status={client.status} />
          <span>{details.stats.activeCatalog ? `Catalog ${details.stats.activeCatalog}` : "No catalog distributed"}</span>
          <span>Created {formatDate(client.createdAt)}</span>
        </div>
      </div>
    </div>
    <div className="detail-metrics rich">
      <SummaryItem label="Visits" value={details.stats.visits} />
      <SummaryItem label="Completed" value={details.stats.completedVisits} />
      <SummaryItem label="Open follow-ups" value={details.stats.openFollowUps} />
      <SummaryItem label="Catalog distributions" value={details.catalogs.filter((item) => ["ISSUED", "REPLACEMENT_ISSUED"].includes(item.status)).length} />
    </div>
    <div className="detail-tabs">
      {(["overview", "visits", "catalogs", "activity"] as const).map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item.charAt(0).toUpperCase() + item.slice(1)}</button>)}
    </div>
    {tab === "overview" && <div className="detail-grid expanded">
      <Detail label="Contact person" value={client.contactName} />
      <Detail label="Designation" value={client.contactDesignation || "Not provided"} />
      <Detail label="Email" value={client.email} />
      <Detail label="Phone" value={client.phone} />
      <Detail label="Business type" value={client.businessType || "Not provided"} />
      <Detail label="Client type" value={normalizedClientType(client.clientType)} />
      <Detail label="Location" value={client.location} />
      <Detail label="Sales owner" value={client.ownerName} />
      <Detail label="Website" value={client.website || "Not provided"} />
      <Detail label="Record updated" value={formatDate(client.updatedAt)} />
      <div className="detail bio-detail"><span>Full address</span><strong>{client.address}</strong></div>
      <div className="detail bio-detail"><span>Client notes</span><strong>{client.notes || "No additional client notes recorded."}</strong></div>
    </div>}
    {tab === "visits" && <PaginatedCollection
      items={details.visits}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No visits"
      emptyBody="No visits are linked to this client."
      renderItem={(visit) => <button className="detail-list-row" key={visit.id} onClick={() => onVisit(visit)}>
        <div>
          <strong>{visit.title || visit.purpose}</strong>
          <span>{visit.userName} · {visit.purpose} · {visit.location}</span>
          <small className={`catalog-activity-label ${visit.catalogAction.toLowerCase()}`}>
            {visit.catalogAction === "DISTRIBUTED"
              ? `Catalog distributed${visit.catalogCode ? ` · ${visit.catalogCode}` : ""}`
              : visit.catalogAction === "PRESENTED"
                ? "Visited with catalog · presented only"
                : "Visited without catalog"}
          </small>
          <ProgressBar value={visit.progress ?? progressForVisit(visit.status)} />
        </div>
        <div><strong>{formatDate(visit.visitDate)}</strong><StatusPill status={visit.status} /></div>
      </button>}
    />}
    {tab === "catalogs" && <PaginatedCollection
      items={details.catalogs}
      pageSize={5}
      pageSizes={[5, 10, 20]}
      emptyTitle="No catalog distribution"
      emptyBody="This client has no catalog distribution history. A catalog can be distributed only from a visit record."
      renderItem={(catalog) => <button className="detail-list-row" key={catalog.id} onClick={() => onCatalog(catalog)}>
        <div>
          <strong>{catalog.reference}</strong>
          <span>{catalog.catalogType} · {catalog.distributionSource === "CLIENT_VISIT" ? "distributed from client visit" : "legacy workflow"} · {catalog.requestedBy}</span>
        </div>
        <div><strong>{catalog.catalogCode ?? formatDate(catalog.createdAt)}</strong><StatusPill status={catalog.status} /></div>
      </button>}
    />}
    {tab === "activity" && <Timeline items={details.activity} />}
  </div>;
}


