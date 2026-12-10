"use client";

import { useState, type FormEvent } from "react";
import { displayName, stableRecordKey } from "@/lib/display";
import type { Actor, DepartmentOption, RoleOption, UserRecord } from "../../types";
import { LOCATIONS } from "../../constants";
import { Field, FormActions, PasswordField } from "../../components/primitives";

export function UserForm({ actor, users, roles, departments, onSubmit }: { actor: Actor; users: UserRecord[]; roles: RoleOption[]; departments: DepartmentOption[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [managerUserId, setManagerUserId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const assignableRoles = roles.length
    ? roles.filter((role) => actor.permissions.includes("roles.manage") || ["SALES_USER", "USER"].includes(role.key))
    : [
        { key: "SALES_USER", name: "Sales User", description: "", permissions: [], isSystem: true },
        ...(actor.role === "SUPER_ADMIN" ? [
          { key: "SALES_MANAGER", name: "Sales Manager", description: "", permissions: [], isSystem: true },
          { key: "ADMIN", name: "Admin", description: "", permissions: [], isSystem: true },
          { key: "HR", name: "HR", description: "", permissions: [], isSystem: true },
          { key: "ACCOUNTS", name: "Accounts", description: "", permissions: [], isSystem: true },
        ] : []),
      ];
  const managerName = users.find((user) => user.id === managerUserId)?.name ?? "";
  const departmentName = departments.find((department) => department.id === departmentId)?.name ?? "";
  const validationMessage = (field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => {
    if (field.validity.valueMissing) {
      const requiredMessages: Record<string, string> = {
        employeeId: "Enter an employee ID.",
        name: "Enter the employee’s full name.",
        email: "Enter the employee’s work email.",
        password: "Set a temporary password.",
        phone: "Enter the employee’s mobile number.",
        location: "Select the employee’s base location.",
        territory: "Enter the employee’s assigned territory.",
      };
      return requiredMessages[field.name] || "Complete this required field.";
    }
    if (field.name === "employeeId" && field.validity.patternMismatch) return "Use employee ID format H-0001.";
    if (field.name === "email" && field.validity.typeMismatch) return "Enter a valid work email address.";
    if (field.name === "password" && field.validity.tooShort) return "Use at least 12 characters for the temporary password.";
    return field.validationMessage || "Check this field and try again.";
  };
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const invalidFields = Array.from(form.elements).filter((element): element is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement,
    ).filter((field) => !field.checkValidity());
    if (invalidFields.length) {
      const nextErrors = Object.fromEntries(invalidFields.map((field) => [field.name, validationMessage(field)]));
      setErrors(nextErrors);
      const firstInvalid = invalidFields[0];
      requestAnimationFrame(() => {
        firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
        firstInvalid.focus({ preventScroll: true });
      });
      return;
    }
    setErrors({});
    onSubmit(event);
  };
  const clearFieldError = (name: string) => setErrors((current) => {
    if (!current[name]) return current;
    const next = { ...current };
    delete next[name];
    return next;
  });
  const invalidProps = (name: string) => ({
    "aria-invalid": errors[name] ? true as const : undefined,
  });

  return <form data-testid="user-form" className="form-grid" noValidate onSubmit={handleSubmit}>
    {Object.keys(errors).length > 0 && <div className="form-validation-summary span-2" role="alert"><strong>Complete the highlighted fields</strong><span>{Object.keys(errors).length} required {Object.keys(errors).length === 1 ? "field needs" : "fields need"} attention before this team member can be added.</span></div>}
    <Field label="Profile photo" span={2}><input name="photo" type="file" accept="image/*" /></Field>
    <Field label="Employee ID" required helper={errors.employeeId ? undefined : "Use the canonical format H-0001."} error={errors.employeeId}><input name="employeeId" placeholder="Example: H-0035" pattern="H-[0-9]{4}" required {...invalidProps("employeeId")} onInput={() => clearFieldError("employeeId")} /></Field>
    <Field label="Full name" required helper={errors.name ? undefined : "Enter the employee’s official display name."} error={errors.name}><input name="name" autoComplete="name" required {...invalidProps("name")} onInput={() => clearFieldError("name")} /></Field>
    <Field label="Work email" required helper={errors.email ? undefined : "This email is used for sign-in and notifications."} error={errors.email}><input name="email" type="email" placeholder="name@harrington.com.bd" autoComplete="email" required {...invalidProps("email")} onInput={() => clearFieldError("email")} /></Field>
    <PasswordField error={errors.password} onInput={() => clearFieldError("password")} />
    <Field label="Mobile number" required helper={errors.phone ? undefined : "Use a reachable Bangladesh mobile number."} error={errors.phone}><input name="phone" placeholder="01XXXXXXXXX" inputMode="tel" autoComplete="tel" required {...invalidProps("phone")} onInput={() => clearFieldError("phone")} /></Field>
    <Field label="Role"><select name="roleKey" defaultValue="SALES_USER">{assignableRoles.map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}</select></Field>
    <Field label="Manager"><select name="managerUserId" value={managerUserId} onChange={(event) => setManagerUserId(event.target.value)}><option value="">Not assigned</option>{users.filter((user) => Boolean(user.id) && ["SUPER_ADMIN", "ADMIN", "SALES_MANAGER", "HR"].includes(user.role)).map((user, index) => <option key={stableRecordKey("manager-option", user.id, user.employeeId, index)} value={user.id}>{displayName(user.name, user.employeeId)} · {user.employeeId || "ID unavailable"}</option>)}</select><input type="hidden" name="manager" value={managerName} /></Field>
    <Field label="Designation"><input name="designation" placeholder="Sales Executive / Admin" /></Field>
    <Field label="Department"><select name="departmentId" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}><option value="">Not assigned</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select><input type="hidden" name="department" value={departmentName} /></Field>
    <Field label="Base location" required helper={errors.location ? undefined : "Required for team assignment and reporting."} error={errors.location}><select name="location" defaultValue="" required {...invalidProps("location")} onChange={() => clearFieldError("location")}><option value="">Select a base location</option>{LOCATIONS.map((location) => <option key={location}>{location}</option>)}</select></Field>
    <Field label="Territory" required error={errors.territory}><input name="territory" placeholder="Example: Gulshan – Banani" required {...invalidProps("territory")} onInput={() => clearFieldError("territory")} /></Field>
    <FormActions submit="Add team member" />
  </form>;
}

export function UserEditForm({ actor, user, users, roles, departments, onSubmit }: { actor: Actor; user: UserRecord; users: UserRecord[]; roles: RoleOption[]; departments: DepartmentOption[]; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const assignableRoles = roles.length ? roles : [
    { key: "SALES_USER", name: "Sales User", description: "", permissions: [], isSystem: true },
    { key: "SALES_MANAGER", name: "Sales Manager", description: "", permissions: [], isSystem: true },
    { key: "ADMIN", name: "Admin", description: "", permissions: [], isSystem: true },
    { key: "HR", name: "HR", description: "", permissions: [], isSystem: true },
    { key: "ACCOUNTS", name: "Accounts", description: "", permissions: [], isSystem: true },
  ];
  return <form className="form-grid" onSubmit={onSubmit}>
    <Field label="Employee ID"><input name="employeeId" defaultValue={user.employeeId} required /></Field>
    <Field label="Full name"><input name="name" defaultValue={user.name} required /></Field>
    <Field label="Work email"><input name="email" type="email" defaultValue={user.email} required /></Field>
    <Field label="Mobile number"><input name="phone" defaultValue={user.phone} required /></Field>
    <Field label="Role"><select name="roleKey" defaultValue={user.roleKey || user.role} disabled={!actor.permissions.includes("roles.manage") || user.role === "SUPER_ADMIN"}>{assignableRoles.map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}{user.role === "SUPER_ADMIN" && <option value="SUPER_ADMIN">Super Admin</option>}</select></Field>
    <Field label="Status">{actor.id === user.id ? <><input value={`${user.status} · protected for your own account`} disabled /><input type="hidden" name="status" value={user.status} /><small className="field-note">You cannot deactivate your own signed-in account.</small></> : <select name="status" defaultValue={user.status}><option value="ACTIVE">Active</option><option value="PENDING">Pending</option><option value="INACTIVE">Inactive</option></select>}</Field>
    <Field label="Manager"><select name="managerUserId" defaultValue={user.managerUserId || ""}><option value="">Not assigned</option>{users.filter((candidate) => candidate.id !== user.id && ["SUPER_ADMIN", "ADMIN", "SALES_MANAGER", "HR"].includes(candidate.role)).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.employeeId}</option>)}</select></Field>
    <Field label="Manager display name"><input name="manager" defaultValue={user.manager ?? ""} /></Field>
    <Field label="Designation"><input name="designation" defaultValue={user.designation} /></Field>
    <Field label="Department"><select name="departmentId" defaultValue={user.departmentId || ""}><option value="">Not assigned</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></Field>
    <Field label="Department display name"><input name="department" defaultValue={user.department} /></Field>
    <Field label="Base location"><select name="location" defaultValue={user.location} required>{LOCATIONS.map((location) => <option key={location}>{location}</option>)}</select></Field>
    <Field label="Territory"><input name="territory" defaultValue={user.territory} required /></Field>
    <Field label="Professional bio" span={2}><textarea name="bio" defaultValue={user.bio} rows={4} maxLength={500} /></Field>
    <FormActions submit="Save employee changes" />
  </form>;
}
