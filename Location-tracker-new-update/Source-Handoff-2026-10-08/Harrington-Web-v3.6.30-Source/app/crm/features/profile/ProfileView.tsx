"use client";

import type { FormEvent } from "react";
import type { Actor, ProfileRecord } from "../../types";
import { LOCATIONS } from "../../constants";
import { Avatar, Detail, Field, FormActions, PanelHeader, SectionIntro, StatePanel, StatusPill, SummaryItem } from "../../components/primitives";
import { roleLabel } from "../../utils/formatters";

export function ProfileView({ actor, profile, onSubmit }: { actor: Actor; profile: ProfileRecord | null; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  if (!profile || profile.id !== actor.id) return <div className="page-stack"><StatePanel title="Loading your profile" detail="Verifying the active account before personal data can be displayed or changed." tone="loading" /></div>;
  const source = profile;
  return <div className="page-stack" key={actor.id}>
    <SectionIntro eyebrow="PERSONAL WORKSPACE" title="My profile" body="Every user, Admin, and Super Admin can maintain their own professional details and profile photo." action={<StatusPill status={source.status} />} />
    <section className="profile-layout">
      <article className="panel profile-summary-card">
        <div className="profile-cover" />
        <div className="profile-identity"><Avatar name={source.name} photoKey={source.photoKey} /><h2>{source.name}</h2><p>{source.designation || roleLabel(source.role)}</p><span>{source.department || "Harrington Field Operations"}</span>{source.about && <em>{source.about}</em>}</div>
        <div className="profile-stats"><SummaryItem label="Clients" value={source.stats.clients} /><SummaryItem label="Visits" value={source.stats.visits} /><SummaryItem label="Follow-ups" value={source.stats.followUps} /><SummaryItem label="Catalogs" value={source.stats.catalogs} /></div>
        <div className="profile-readonly"><Detail label="Employee ID" value={source.employeeId} /><Detail label="Work email" value={source.email} /><Detail label="Role" value={roleLabel(source.role)} /><Detail label="Manager" value={source.manager ?? "Not assigned"} /></div>
      </article>
      <article className="panel profile-form-card">
        <PanelHeader eyebrow="EDIT PROFILE" title="Professional details" />
        <form className="form-grid profile-form" onSubmit={onSubmit}>
          <Field label="Profile photo" span={2}><input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></Field>
          <Field label="Full name"><input name="name" defaultValue={source.name} required /></Field>
          <Field label="Mobile number"><input name="phone" defaultValue={source.phone} placeholder="01XXXXXXXXX" required /></Field>
          <Field label="Designation"><input name="designation" defaultValue={source.designation} placeholder="Sales Executive / Admin" /></Field>
          <Field label="Department"><input name="department" defaultValue={source.department} placeholder="Sales & Marketing" /></Field>
          <Field label="Base location"><select name="location" defaultValue={source.location} required>{LOCATIONS.map((location) => <option key={location}>{location}</option>)}</select></Field>
          <Field label="Territory"><input name="territory" defaultValue={source.territory} required /></Field>
          <Field label="About me" span={2}><textarea name="about" defaultValue={source.about} maxLength={240} rows={3} placeholder="A short introduction visible on your own professional profile." /></Field>
          <Field label="Professional bio" span={2}><textarea name="bio" defaultValue={source.bio} maxLength={1000} rows={5} placeholder="Add your responsibilities, experience, specialties, or territory focus." /></Field>
          <FormActions submit="Save profile changes" />
        </form>
      </article>
    </section>
  </div>;
}

