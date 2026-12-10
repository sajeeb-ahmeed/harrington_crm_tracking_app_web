"use client";

import type { FormEvent } from "react";
import { displayName, initials, stableRecordKey } from "@/lib/display";
import type { Actor, ClientRecord, UserRecord } from "../../types";
import { BUSINESS_TYPES, CLIENT_TYPES, LOCATIONS, normalizedClientType } from "../../constants";
import { Detail, Field, FormActions, StatusPill } from "../../components/primitives";

export function ClientForm({ actor, users, onSubmit }: { actor: Actor; users: UserRecord[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <form data-testid="client-form" className="form-grid" onSubmit={onSubmit}>
    <div className="form-section-heading"><span>01</span><div><strong>Client identity</strong><p>Create the canonical client profile before any visit or catalog distribution.</p></div></div>
    <Field label="Business / company name" span={2}><input name="businessName" placeholder="Legal or trading name" required /></Field>
    <Field label="Client / contact name"><input name="contactName" placeholder="Primary contact person" required /></Field>
    <Field label="Contact designation"><input name="contactDesignation" placeholder="Architect, Director, Procurement Lead" /></Field>
    <Field label="Business email"><input name="email" type="email" placeholder="contact@company.com" required /></Field>
    <Field label="Phone number"><input name="phone" placeholder="01XXXXXXXXX" required /></Field>
    <Field label="Website"><input name="website" type="url" placeholder="https://company.com" /></Field>
    <Field label="Business type"><select name="businessType" required><option value="">Select business type</option>{BUSINESS_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></Field>
    <Field label="Client type"><select name="clientType" required><option value="">Select client type</option>{CLIENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></Field>
    <div className="form-section-heading"><span>02</span><div><strong>Location & ownership</strong><p>Store the complete client profile and assign the responsible representative.</p></div></div>
    <Field label="Location"><select name="location" required><option value="">Select location</option>{LOCATIONS.map((x) => <option key={x}>{x}</option>)}</select></Field>
    <Field label="Full address"><input name="address" placeholder="Road, area, city" required /></Field>
    {actor.role !== "SALES_USER" && <Field label="Sales owner" span={2}><select name="ownerUserId" required><option value="">Select Sales User</option>{users.filter((user) => Boolean(user.id) && user.role === "SALES_USER" && user.status === "ACTIVE").map((user, index) => <option key={stableRecordKey("sales-owner", user.id, user.employeeId, index)} value={user.id}>{displayName(user.name, user.employeeId)} · {user.territory || "Territory unavailable"}</option>)}</select></Field>}
    <Field label="Client notes" span={2}><textarea name="notes" rows={3} placeholder="Project context, relationship notes, decision-makers, or relevant information" /></Field>
    <div className="duplicate-note"><span>✓</span><p><strong>Client-only creation</strong>Name, email, phone, and close-name similarity are checked for duplicates. No catalog is assigned from this form.</p></div>
    <FormActions submit="Create client profile" />
  </form>;
}

export function ClientEditForm({ actor, users, client, onSubmit }: { actor: Actor; users: UserRecord[]; client: ClientRecord; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <form className="form-grid" onSubmit={onSubmit}>
    <Field label="Business / company name" span={2}><input name="businessName" defaultValue={client.businessName} required /></Field>
    <Field label="Client / contact name"><input name="contactName" defaultValue={client.contactName} required /></Field>
    <Field label="Contact designation"><input name="contactDesignation" defaultValue={client.contactDesignation ?? ""} /></Field>
    <Field label="Business email"><input name="email" type="email" defaultValue={client.email} required /></Field>
    <Field label="Phone number"><input name="phone" defaultValue={client.phone} required /></Field>
    <Field label="Website"><input name="website" type="url" defaultValue={client.website ?? ""} /></Field>
    <Field label="Business type"><select name="businessType" defaultValue={client.businessType || "Other"} required>{BUSINESS_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></Field>
    <Field label="Client type"><select name="clientType" defaultValue={normalizedClientType(client.clientType)} required>{CLIENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></Field>
    <Field label="Location"><select name="location" defaultValue={client.location} required>{LOCATIONS.map((x) => <option key={x}>{x}</option>)}</select></Field>
    <Field label="Full address"><input name="address" defaultValue={client.address} required /></Field>
    {actor.role !== "SALES_USER" && <Field label="Sales owner"><select name="ownerUserId" defaultValue={client.ownerUserId} required>{users.filter((user) => Boolean(user.id) && user.role === "SALES_USER" && user.status === "ACTIVE").map((user, index) => <option key={stableRecordKey("sales-owner", user.id, user.employeeId, index)} value={user.id}>{displayName(user.name, user.employeeId)} · {user.territory || "Territory unavailable"}</option>)}</select></Field>}
    <Field label="Record status"><select name="status" defaultValue={client.status}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive / archived</option></select></Field>
    <Field label="Client notes" span={2}><textarea name="notes" rows={3} defaultValue={client.notes ?? ""} /></Field>
    <div className="duplicate-note"><span>✓</span><p><strong>Canonical update validation</strong>Company name, email, and phone are checked against every other client profile before saving.</p></div>
    <FormActions submit="Save client changes" />
  </form>;
}

export function ClientVisitSnapshot({ client }: { client: ClientRecord }) {
  return <section className="client-visit-snapshot span-2" aria-label="Selected client profile">
    <div className="client-snapshot-head"><div className="detail-company-mark">{initials(client.businessName)}</div><div><p className="eyebrow">SELECTED CLIENT</p><h3>{client.businessName}</h3><p>{client.businessType || normalizedClientType(client.clientType)} · {normalizedClientType(client.clientType)} · {client.location}</p></div><StatusPill status={client.catalogCode ? "CATALOG ASSIGNED" : "NO CATALOG"} /></div>
    <div className="client-snapshot-grid"><Detail label="Contact" value={`${client.contactName}${client.contactDesignation ? ` · ${client.contactDesignation}` : ""}`} /><Detail label="Phone" value={client.phone} /><Detail label="Email" value={client.email} /><Detail label="Business / client type" value={`${client.businessType || "Not classified"} · ${normalizedClientType(client.clientType)}`} /><Detail label="Address" value={client.address} /><Detail label="Website" value={client.website || "Not provided"} /><Detail label="Sales owner" value={client.ownerName} /><Detail label="Current catalog" value={client.catalogCode ?? "Not distributed"} /><div className="detail bio-detail client-snapshot-note"><span>Client notes</span><strong>{client.notes || "No client notes recorded."}</strong></div></div>
  </section>;
}
