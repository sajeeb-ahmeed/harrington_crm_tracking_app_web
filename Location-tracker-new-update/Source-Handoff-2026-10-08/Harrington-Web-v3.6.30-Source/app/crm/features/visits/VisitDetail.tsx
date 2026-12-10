"use client";

import type { Visit } from "../../types";
import { normalizedClientType } from "../../constants";
import { Detail, PanelHeader, StatusPill } from "../../components/primitives";
import { formatDate, formatDateTime } from "../../utils/formatters";
import { ProgressBar, progressForVisit } from "./VisitCalendar";

export function VisitDetail({ visit }: { visit: Visit }) {
  const progress = visit.progress ?? progressForVisit(visit.status);
  const client = visit.client;
  const catalogLabel = visit.catalogAction === "DISTRIBUTED"
    ? "Distributed to client"
    : visit.catalogAction === "PRESENTED"
      ? "Presented / carried only"
      : "No catalog";
  return <div className="record-detail visit-record-detail">
    <div className="record-detail-head">
      <div>
        <p className="eyebrow">CLIENT VISIT</p>
        <h3>{visit.title || visit.clientName}</h3>
        <p>{visit.clientName} · {visit.purpose} · {visit.location}</p>
      </div>
      <div className="visit-detail-status"><StatusPill status={visit.status} /><strong>{progress}% progress</strong></div>
    </div>
    <div className="record-progress"><div><span>Visit progress</span><b>{progress}%</b></div><ProgressBar value={progress} /></div>

    <section className="detail-section">
      <PanelHeader eyebrow="VISIT INFORMATION" title="Activity and follow-up" />
      <div className="detail-grid expanded">
        <Detail label="Representative" value={visit.userName} />
        <Detail label="Visit date" value={formatDate(visit.visitDate)} />
        <Detail label="Outcome" value={visit.outcome} />
        <Detail label="Products discussed" value={visit.products} />
        <Detail label="Follow-up due" value={visit.followUpDate ? formatDate(visit.followUpDate) : "Not required"} />
        <Detail label="Follow-up status" value={visit.followUpStatus ?? "Not required"} />
        <div className="detail bio-detail"><span>What happened / notes</span><strong>{visit.notes || "No additional notes recorded."}</strong></div>
        {visit.nextAction && <div className="detail bio-detail"><span>Next action</span><strong>{visit.nextAction}</strong></div>}
        {visit.followUpCompletionNote && <div className="detail bio-detail"><span>Completion note</span><strong>{visit.followUpCompletionNote}</strong></div>}
      </div>
    </section>

    <section className="detail-section catalog-detail-section">
      <PanelHeader eyebrow="CATALOG TRACKING" title={catalogLabel} />
      <div className="detail-grid expanded">
        <Detail label="Visited with catalog" value={visit.visitedWithCatalog ? "Yes" : "No"} />
        <Detail label="Catalog action" value={catalogLabel} />
        <Detail label="Catalog collection" value={visit.catalogType || "Not applicable"} />
        <Detail label="Catalog code" value={visit.catalogCode || "Not allocated"} />
        <Detail label="Received by" value={visit.catalogReceiver || "Not applicable"} />
        <Detail label="Distributed at" value={visit.catalogDistributedAt ? formatDateTime(visit.catalogDistributedAt) : "Not distributed"} />
        <div className="detail bio-detail"><span>Distribution note</span><strong>{visit.catalogDistributionNote || "No catalog distribution note."}</strong></div>
        {visit.catalogAction === "DISTRIBUTED" && <div className="catalog-policy-proof"><span>ONE CLIENT · ONE CATALOG</span><strong>Verified from this visit record</strong><p>The catalog allocation is permanently linked to this client and visit history.</p></div>}
      </div>
    </section>

    <section className="detail-section">
      <PanelHeader eyebrow="SELECTED CLIENT" title={client?.businessName || visit.clientName} />
      <div className="detail-grid expanded">
        <Detail label="Contact person" value={client?.contactName || "Open the client record for contact details"} />
        <Detail label="Designation" value={client?.contactDesignation || "Not provided"} />
        <Detail label="Phone" value={client?.phone || "Not provided"} />
        <Detail label="Email" value={client?.email || "Not provided"} />
        <Detail label="Business type" value={client?.businessType || "Not provided"} />
        <Detail label="Client type" value={client ? normalizedClientType(client.clientType) : "Not provided"} />
        <Detail label="Location" value={client?.location || visit.location} />
        <Detail label="Current catalog" value={client?.currentCatalogCode || visit.clientCurrentCatalogCode || "No catalog distributed"} />
        <div className="detail bio-detail"><span>Address</span><strong>{client?.address || "Open the client profile for the full address."}</strong></div>
        <Detail label="Website" value={client?.website || "Not provided"} />
      </div>
    </section>
  </div>;
}
