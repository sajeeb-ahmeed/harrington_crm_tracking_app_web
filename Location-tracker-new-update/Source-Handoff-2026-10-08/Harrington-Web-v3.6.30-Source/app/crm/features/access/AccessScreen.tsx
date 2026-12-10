"use client";

import Image from "next/image";
import type { FormEvent } from "react";
import { useState } from "react";
import { LOCATIONS } from "../../constants";
import { Field } from "../../components/primitives";

export function AccessScreen({
  access,
  loginLoading,
  loginError,
  registrationLoading,
  registrationError,
  registrationResult,
  onLogin,
  onRegister,
}: {
  access: { status: number; message: string } | null;
  loginLoading: boolean;
  loginError: string;
  registrationLoading: boolean;
  registrationError: string;
  registrationResult: string;
  onLogin: (event: FormEvent<HTMLFormElement>) => void;
  onRegister: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const showLogin = (access?.status ?? 401) === 401;
  const [registerMode, setRegisterMode] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const pendingApproval =
    access?.message.toLowerCase().includes("awaiting admin approval") ?? false;
  const showRegistration = registerMode;

  return (
    <main className="access-screen">
      <section className={`access-card ${showRegistration ? "registration" : ""}`}>
        <div className="access-brand">
          <Image
            className="brand-wordmark auth"
            src="/harrington-logo.webp"
            alt="Harrington"
            width={273}
            height={53}
            priority
          />
        </div>
        <p className="eyebrow">
          {showRegistration
            ? "SALES USER REGISTRATION"
            : showLogin
              ? "SECURE CRM ACCESS"
              : "PRIVATE WORKSPACE"}
        </p>
        <h1>
          {showRegistration
            ? "Create your Sales User profile"
            : showLogin
              ? "Sign in to continue"
              : pendingApproval
                ? "Approval pending"
                : "Account access required"}
        </h1>
        <p className="access-copy">
          {showRegistration
            ? "Submit your employee details. An Admin must approve the profile before dashboard access is enabled."
            : (access?.message ??
              "Authentication is required to access Harrington Field Operations.")}
        </p>

        {showRegistration ? (
          <>
            {registrationResult ? (
              <div className="registration-success" role="status">
                <strong>Registration submitted</strong>
                <span>{registrationResult}</span>
              </div>
            ) : (
              <RegistrationForm
                loading={registrationLoading}
                error={registrationError}
                onSubmit={onRegister}
              />
            )}
            <button
              className="access-link"
              type="button"
              onClick={() => setRegisterMode(false)}
            >
              ← Back to sign in
            </button>
          </>
        ) : showLogin ? (
          <>
            <form
              className="access-form"
              data-testid="local-login-form"
              onSubmit={onLogin}
            >
              <label>
                <span>Email</span>
                <input
                  data-testid="login-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  required
                />
              </label>
              <label>
                <span>Password</span>
                <input
                  data-testid="login-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                />
              </label>
              {loginError && (
                <p className="login-error" role="alert">
                  {loginError}
                </p>
              )}
              <button
                data-testid="login-submit"
                className="primary-button"
                type="submit"
                disabled={loginLoading}
              >
                {loginLoading ? "Signing in..." : "Sign in"}
              </button>
            </form>
            <button
              aria-controls="password-recovery-help"
              aria-expanded={recoveryOpen}
              className="access-link"
              type="button"
              onClick={() => setRecoveryOpen((current) => !current)}
            >
              Forgot password?
            </button>
            {recoveryOpen ? (
              <div className="password-recovery-help" id="password-recovery-help" role="status">
                <strong>Password recovery</strong>
                <span>
                  Contact a Super Admin. They can open Employees, select your profile,
                  and choose Reset password. For security, passwords are never sent by email.
                </span>
              </div>
            ) : null}
            <button
              data-testid="open-registration"
              className="access-link"
              type="button"
              onClick={() => setRegisterMode(true)}
            >
              Create my Sales User account
            </button>
            <div className="local-access-note">
              <strong>Secure password access</strong>
              <span>
                Sign in with an approved Harrington CRM account. Contact a Super
                Admin if you need access.
              </span>
            </div>
          </>
        ) : pendingApproval ? (
          <div className="registration-success">
            <strong>Waiting for approval</strong>
            <span>
              An Admin or Super Admin must approve your Sales User profile before
              you can open the dashboard.
            </span>
          </div>
        ) : (
          <div className="access-help">
            Ask a Harrington Super Admin to provision your authenticated work
            email.
          </div>
        )}
      </section>
    </main>
  );
}

function RegistrationForm({
  loading,
  error,
  onSubmit,
}: {
  loading: boolean;
  error: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form
      className="registration-form"
      data-testid="sales-registration-form"
      onSubmit={onSubmit}
    >
      <Field label="Profile photo" span={2}>
        <input name="photo" type="file" accept="image/*" />
      </Field>
      <Field label="Employee ID">
        <input name="employeeId" placeholder="H-041" required />
      </Field>
      <Field label="Full name">
        <input name="name" placeholder="Your full name" required />
      </Field>
      <Field label="Email">
        <input
          name="email"
          type="email"
          autoComplete="username"
          placeholder="name@harrington.com.bd"
          required
        />
      </Field>
      <Field label="Password">
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          required
        />
      </Field>
      <Field label="Mobile number">
        <input name="phone" placeholder="01XXXXXXXXX" required />
      </Field>
      <Field label="Manager">
        <input name="manager" placeholder="Manager name, if known" />
      </Field>
      <Field label="Base location">
        <select name="location" required>
          <option value="">Select location</option>
          {LOCATIONS.map((location) => (
            <option key={location}>{location}</option>
          ))}
        </select>
      </Field>
      <Field label="Territory">
        <input name="territory" placeholder="Gulshan - Banani" required />
      </Field>

      {error && (
        <p className="login-error span-2" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions registration-actions">
        <span>New profiles remain pending until Admin approval.</span>
        <button
          data-testid="registration-submit"
          className="primary-button"
          type="submit"
          disabled={loading}
        >
          {loading ? "Submitting..." : "Submit for approval"}
        </button>
      </div>
    </form>
  );
}

export function LoadingScreen() {
  return (
    <div className="loading-screen">
      <div className="loading-brand">
        <Image
          className="brand-wordmark loading"
          src="/harrington-logo.webp"
          alt="Harrington"
          width={273}
          height={53}
          priority
        />
      </div>
      <div className="loading-line">
        <i />
      </div>
      <p>Preparing field operations...</p>
    </div>
  );
}
