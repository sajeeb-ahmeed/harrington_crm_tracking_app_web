"use client";

import type { FormEvent } from "react";
import { useState } from "react";
import { displayName, stableRecordKey } from "@/lib/display";
import type { Actor, ClientRecord, UserRecord, Visit } from "../../types";
import { LOCATIONS } from "../../constants";
import { Field, FormActions } from "../../components/primitives";
import { roleLabel } from "../../utils/formatters";
import { ClientVisitSnapshot } from "../clients/ClientForms";

export function VisitForm({ actor, clients, users, onSubmit }: { actor: Actor; clients: ClientRecord[]; users: UserRecord[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [selectedClientId, setSelectedClientId] = useState("");
  const [location, setLocation] = useState("");
  const [outcome, setOutcome] = useState("Positive");
  const [visitedWithCatalog, setVisitedWithCatalog] = useState("NO");
  const [catalogAction, setCatalogAction] = useState<"PRESENTED" | "DISTRIBUTED">("PRESENTED");
  const selectedClient = clients.find((client) => client.id === selectedClientId) ?? null;
  const hasCatalog = Boolean(selectedClient?.catalogCode);

  return <form data-testid="visit-form" className="form-grid" onSubmit={onSubmit}>
    <div className="form-section-heading"><span>01</span><div><strong>Select existing client</strong><p>The selected client profile is shown for confirmation before the visit is saved.</p></div></div>
    <Field label="Client" span={2}><select name="clientId" value={selectedClientId} onChange={(event) => { const id = event.target.value; setSelectedClientId(id); const client = clients.find((item) => item.id === id); setLocation(client?.location ?? ""); if (client?.catalogCode) setCatalogAction("PRESENTED"); }} required><option value="">Select client</option>{clients.filter((client) => client.status === "ACTIVE").map((client) => <option key={client.id} value={client.id}>{client.businessName} · {client.location}</option>)}</select></Field>
    {selectedClient && <ClientVisitSnapshot client={selectedClient} />}
    {selectedClient && selectedClient.latitude == null && selectedClient.longitude == null && (
      <label className="checkpoint-consent span-2">
        <input type="checkbox" name="setClientCoordinates" value="true" />
        <span><strong>Set this client’s location from the verified visit checkpoint</strong><small>Available only when GPS accuracy is 50 metres or better. The location can be corrected later by an authorized manager.</small></span>
      </label>
    )}
    <div className="form-section-heading"><span>02</span><div><strong>Visit record</strong><p>Capture the representative, purpose, outcome, notes, and follow-up.</p></div></div>
    <Field label="Visit title" span={2}><input name="title" placeholder="Example: Project specification meeting" required /></Field>
    {actor.role !== "SALES_USER" && <Field label="Representative"><select name="userId" required><option value="">Select team member</option>{users.filter((user) => Boolean(user.id) && user.status === "ACTIVE" && (actor.role === "SUPER_ADMIN" ? ["ADMIN", "SALES_USER"].includes(user.role) : user.role === "SALES_USER" || user.id === actor.id)).map((user, index) => <option key={stableRecordKey("visit-owner", user.id, user.employeeId, index)} value={user.id}>{displayName(user.name, user.employeeId)} · {roleLabel(user.role)}</option>)}</select></Field>}
    <Field label="Visit date"><input name="visitDate" type="date" defaultValue={today} required /></Field>
    <Field label="Location"><select name="location" value={location} onChange={(event) => setLocation(event.target.value)} required><option value="">Select location</option>{LOCATIONS.map((x) => <option key={x}>{x}</option>)}</select></Field>
    <Field label="Purpose"><select name="purpose" required><option value="">Select purpose</option><option>Introductory meeting</option><option>Project specification</option><option>Product presentation</option><option>Sample review</option><option>Site visit</option><option>Relationship visit</option><option>Design consultation</option></select></Field>
    <Field label="Outcome / progress"><select name="outcome" value={outcome} onChange={(event) => { const value = event.target.value; setOutcome(value); if (value === "Planned") setVisitedWithCatalog("NO"); }} required><option>Positive</option><option>Follow-up required</option><option>No decision</option><option>Not interested</option><option>Planned</option></select></Field>
    <Field label="Products of interest"><input name="products" placeholder="Bathware, kitchenware, finishes" required /></Field>
    <Field label="Visit notes" span={2}><textarea name="notes" rows={3} placeholder="Who you met, needs discussed, and key context" /></Field>
    <Field label="Next action"><input name="nextAction" placeholder="Required when follow-up is needed" /></Field>
    <Field label="Follow-up due date"><input name="followUpDate" type="date" /></Field>
    <div className="form-section-heading"><span>03</span><div><strong>Catalog visit tracking</strong><p>Record whether the representative visited with a catalog and whether it was only presented or actually distributed.</p></div></div>
    {outcome === "Planned" ? <div className="duplicate-note warning-note"><span>i</span><p><strong>Catalog activity starts after the visit</strong>A planned future visit is saved without catalog activity. Edit the record after the visit to confirm presentation or distribution.</p><input type="hidden" name="visitedWithCatalog" value="NO" /></div> : <Field label="Did the representative visit with a catalog?"><select name="visitedWithCatalog" value={visitedWithCatalog} onChange={(event) => setVisitedWithCatalog(event.target.value)}><option value="NO">No</option><option value="YES">Yes</option></select></Field>}
    {outcome !== "Planned" && visitedWithCatalog === "YES" && <Field label="Catalog action"><select name="catalogAction" value={catalogAction} onChange={(event) => setCatalogAction(event.target.value as "PRESENTED" | "DISTRIBUTED")}><option value="PRESENTED">Presented / carried only</option><option value="DISTRIBUTED" disabled={hasCatalog}>Distributed to client</option></select></Field>}
    {outcome !== "Planned" && visitedWithCatalog === "YES" && <Field label="Catalog collection"><select name="catalogType" defaultValue="Signature Collection 2026"><option>Signature Collection 2026</option><option>Kitchen Collection 2026</option><option>Commercial Projects 2026</option><option>Harrington Product Catalog</option></select></Field>}
    {outcome !== "Planned" && visitedWithCatalog === "YES" && catalogAction === "DISTRIBUTED" && !hasCatalog && <><Field label="Received by"><input name="catalogReceiver" defaultValue={selectedClient?.contactName ?? ""} placeholder="Client representative who received it" /></Field><Field label="Distribution note" span={2}><textarea name="catalogDistributionNote" rows={2} placeholder="Handover context or confirmation note" /></Field></>}
    {outcome !== "Planned" && visitedWithCatalog === "YES" && hasCatalog && <div className="duplicate-note warning-note"><span>!</span><p><strong>One Client, One Catalog protected</strong>This client already has {selectedClient?.catalogCode}. You may record the catalog as presented, but a second original catalog cannot be distributed.</p></div>}
    <div className="form-actions span-2 sticky-action-footer">
      <button className="secondary-button" type="submit" name="visitIntent" value="START" formNoValidate disabled={!selectedClientId}>Start visit with GPS</button>
      <button className="primary-button" type="submit" name="visitIntent" value="SAVE">Save completed visit</button>
    </div>
  </form>;
}

export function VisitEditForm({ actor, clients, users, visit, onSubmit }: { actor: Actor; clients: ClientRecord[]; users: UserRecord[]; visit: Visit; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const lockedDistribution = visit.catalogAction === "DISTRIBUTED" || Boolean(visit.catalogCode);
  const [selectedClientId, setSelectedClientId] = useState(visit.clientId);
  const [location, setLocation] = useState(visit.location);
  const [visitedWithCatalog, setVisitedWithCatalog] = useState(visit.visitedWithCatalog ? "YES" : "NO");
  const [catalogAction, setCatalogAction] = useState<"PRESENTED" | "DISTRIBUTED">(lockedDistribution ? "DISTRIBUTED" : visit.catalogAction === "PRESENTED" ? "PRESENTED" : "PRESENTED");
  const selectedClient = clients.find((client) => client.id === selectedClientId) ?? (visit.client ? ({ ...visit.client, id: visit.clientId, ownerName: visit.userName, createdAt: "", updatedAt: "", catalogCode: visit.client.currentCatalogCode ?? visit.catalogCode ?? null, catalogIssuedAt: null, lastVisit: null, visitCount: 0, notes: "" } as unknown as ClientRecord) : null);
  const hasOtherCatalog = Boolean(selectedClient?.catalogCode && selectedClient.catalogCode !== visit.catalogCode);

  return <form className="form-grid" onSubmit={onSubmit}>
    <Field label="Client" span={2}>{lockedDistribution ? <><input value={selectedClient?.businessName ?? visit.clientName} disabled /><input type="hidden" name="clientId" value={visit.clientId} /></> : <select name="clientId" value={selectedClientId} onChange={(event) => { const id = event.target.value; setSelectedClientId(id); const client = clients.find((item) => item.id === id); setLocation(client?.location ?? location); }} required>{clients.filter((client) => client.status === "ACTIVE" || client.id === visit.clientId).map((client) => <option key={client.id} value={client.id}>{client.businessName} · {client.location}</option>)}</select>}</Field>
    {selectedClient && <ClientVisitSnapshot client={selectedClient} />}
    <Field label="Visit title" span={2}><input name="title" defaultValue={visit.title || visit.purpose} required /></Field>
    {actor.role !== "SALES_USER" && <Field label="Representative">{lockedDistribution ? <><input value={`${visit.userName} · protected distribution owner`} disabled /><input type="hidden" name="userId" value={visit.userId} /></> : <select name="userId" defaultValue={visit.userId} required>{users.filter((user) => Boolean(user.id) && user.status === "ACTIVE" && (actor.role === "SUPER_ADMIN" ? ["ADMIN", "SALES_USER"].includes(user.role) : user.role === "SALES_USER" || user.id === actor.id)).map((user, index) => <option key={stableRecordKey("visit-owner", user.id, user.employeeId, index)} value={user.id}>{displayName(user.name, user.employeeId)} · {roleLabel(user.role)}</option>)}</select>}</Field>}
    <Field label="Visit date"><input name="visitDate" type="date" defaultValue={visit.visitDate} required /></Field>
    <Field label="Location"><select name="location" value={location} onChange={(event) => setLocation(event.target.value)} required>{LOCATIONS.map((x) => <option key={x}>{x}</option>)}</select></Field>
    <Field label="Purpose"><input name="purpose" defaultValue={visit.purpose} required /></Field>
    <Field label="Outcome"><input name="outcome" defaultValue={visit.outcome} required /></Field>
    <Field label="Progress status"><select name="status" defaultValue={visit.status}><option value="PLANNED">Planned · 25%</option><option value="IN_PROGRESS">In progress · 50%</option><option value="FOLLOW_UP">Follow-up · 65%</option><option value="COMPLETED">Completed · 100%</option><option value="CANCELLED">Cancelled · 0%</option></select></Field>
    <Field label="Products of interest"><input name="products" defaultValue={visit.products} required /></Field>
    <Field label="Visit notes" span={2}><textarea name="notes" defaultValue={visit.notes} rows={4} /></Field>
    <Field label="Next action"><input name="nextAction" defaultValue={visit.nextAction ?? ""} /></Field>
    <Field label="Follow-up due date"><input name="followUpDate" type="date" defaultValue={visit.followUpDate ?? ""} /></Field>
    <div className="form-section-heading"><span>03</span><div><strong>Catalog visit tracking</strong><p>Distribution history is protected once an allocation has been created.</p></div></div>
    <Field label="Visited with catalog?">{lockedDistribution ? <><input value="Yes — distributed" disabled /><input type="hidden" name="visitedWithCatalog" value="YES" /></> : <select name="visitedWithCatalog" value={visitedWithCatalog} onChange={(event) => setVisitedWithCatalog(event.target.value)}><option value="NO">No</option><option value="YES">Yes</option></select>}</Field>
    {lockedDistribution ? <><Field label="Catalog action"><input value="Distributed to client" disabled /><input type="hidden" name="catalogAction" value="DISTRIBUTED" /></Field><Field label="Catalog collection"><input name="catalogType" defaultValue={visit.catalogType ?? "Harrington Product Catalog"} /></Field><Field label="Catalog code"><input value={visit.catalogCode ?? "Protected allocation"} disabled /></Field><Field label="Received by"><input name="catalogReceiver" defaultValue={visit.catalogReceiver ?? selectedClient?.contactName ?? ""} /></Field><Field label="Distribution note" span={2}><textarea name="catalogDistributionNote" rows={2} defaultValue={visit.catalogDistributionNote ?? ""} /></Field></> : visitedWithCatalog === "YES" && <><Field label="Catalog action"><select name="catalogAction" value={catalogAction} onChange={(event) => setCatalogAction(event.target.value as "PRESENTED" | "DISTRIBUTED")}><option value="PRESENTED">Presented / carried only</option><option value="DISTRIBUTED" disabled={hasOtherCatalog}>Distributed to client</option></select></Field><Field label="Catalog collection"><select name="catalogType" defaultValue={visit.catalogType ?? "Signature Collection 2026"}><option>Signature Collection 2026</option><option>Kitchen Collection 2026</option><option>Commercial Projects 2026</option><option>Harrington Product Catalog</option></select></Field>{catalogAction === "DISTRIBUTED" && !hasOtherCatalog && <><Field label="Received by"><input name="catalogReceiver" defaultValue={visit.catalogReceiver ?? selectedClient?.contactName ?? ""} /></Field><Field label="Distribution note" span={2}><textarea name="catalogDistributionNote" rows={2} defaultValue={visit.catalogDistributionNote ?? ""} /></Field></>}{hasOtherCatalog && <div className="duplicate-note warning-note"><span>!</span><p><strong>Distribution unavailable</strong>The selected client already has {selectedClient?.catalogCode}.</p></div>}</>}
    <FormActions submit="Save visit changes" />
  </form>;
}
