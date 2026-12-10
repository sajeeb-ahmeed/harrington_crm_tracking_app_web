export const LOCATION_CONSENT_VERSION = 2;
export const LEGACY_LOCATION_CONSENT_VERSION = 1;
export const LOCATION_CONSENT_V2_MIN_APP_VERSION = "1.1.2";
export const LEGACY_LOCATION_APP_VERSION = "1.1.1";

export const LOCATION_CONSENT_SUMMARY =
  "Harrington Field records work location only after check-in and while the company tracking policy permits it. Authorized managers can view current and historical work locations. Check-out stops collection. Location history is retained for the configured retention period. If permission is denied or revoked, tracking stops and check-in may be unavailable until permission is restored.";

export type ConsentRequirementReason =
  | "current_policy"
  | "approved_legacy_client"
  | "legacy_disabled"
  | "legacy_cutoff_expired"
  | "unknown_client"
  | "malformed_client"
  | "conflicting_client";

export type ConsentRequirement = {
  requiredPolicyVersion: 1 | 2;
  legacyCompatibility: boolean;
  reason: ConsentRequirementReason;
  appVersion: string | null;
  buildNumber: number | null;
};

export type ConsentContext = {
  appVersion?: string | null;
  buildNumber?: string | number | null;
  storedAppVersion?: string | null;
  storedBuildNumber?: string | number | null;
  hasExistingLegacyConsent?: boolean;
  legacyConsentedAt?: Date | string | null;
  now?: Date;
  metadataConflict?: boolean;
};

function strictVersionParts(value: string): number[] | null {
  const normalized = String(value || "").trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(normalized)) return null;
  const core = normalized.split(/[+-]/)[0];
  const parts = core.split(".").map((part) => Number.parseInt(part, 10));
  return parts.every((part) => Number.isInteger(part) && part >= 0) ? parts : null;
}

export function compareAppVersions(value: string, minimum: string): number | null {
  const current = strictVersionParts(value);
  const required = strictVersionParts(minimum);
  if (!current || !required) return null;
  const length = Math.max(current.length, required.length, 3);
  for (let index = 0; index < length; index += 1) {
    const a = current[index] ?? 0;
    const b = required[index] ?? 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

export function appVersionAtLeast(value: string, minimum: string): boolean {
  const comparison = compareAppVersions(value, minimum);
  return comparison !== null && comparison >= 0;
}

function parseBuildNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647 ? parsed : null;
}

function boolEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return ["1", "true", "yes", "on"].includes(raw);
}

function legacyCutoff(): Date | null {
  const raw = process.env.LOCATION_CONSENT_LEGACY_CUTOFF?.trim();
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date : null;
}

function legacyConsentAcceptedBefore(): Date | null {
  const raw = process.env.LOCATION_CONSENT_LEGACY_ACCEPTED_BEFORE?.trim();
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Central consent migration policy.
 *
 * Current clients (>= 1.1.2), malformed/unknown clients, and any client without
 * an already-recorded legacy consent require policy v2. The only v1 exception is
 * the deployed 1.1.1 client on a device already known by the server with an
 * existing valid v1 consent. The compatibility path can be disabled/cut off by
 * server environment without changing controllers.
 */
export function resolveConsentRequirement(context: ConsentContext): ConsentRequirement {
  const now = context.now ?? new Date();
  if (context.metadataConflict) {
    return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "conflicting_client", appVersion: null, buildNumber: null };
  }
  const claimedVersion = String(context.appVersion ?? "").trim();
  const storedVersion = String(context.storedAppVersion ?? "").trim();
  const effectiveVersion = claimedVersion || storedVersion;
  const claimedBuild = parseBuildNumber(context.buildNumber);
  const storedBuild = parseBuildNumber(context.storedBuildNumber);
  const effectiveBuild = claimedBuild ?? storedBuild;
  const claimedBuildProvided = context.buildNumber !== null && context.buildNumber !== undefined && String(context.buildNumber).trim() !== "";
  const storedBuildProvided = context.storedBuildNumber !== null && context.storedBuildNumber !== undefined && String(context.storedBuildNumber).trim() !== "";
  if ((claimedBuildProvided && claimedBuild === null) || (storedBuildProvided && storedBuild === null)) {
    return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "malformed_client", appVersion: effectiveVersion || null, buildNumber: null };
  }

  const comparison = effectiveVersion ? compareAppVersions(effectiveVersion, LOCATION_CONSENT_V2_MIN_APP_VERSION) : null;
  if (!effectiveVersion) {
    return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "unknown_client", appVersion: null, buildNumber: effectiveBuild };
  }
  if (comparison === null) {
    return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "malformed_client", appVersion: effectiveVersion, buildNumber: effectiveBuild };
  }
  if (comparison >= 0) {
    if (effectiveBuild === null) {
      return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "malformed_client", appVersion: effectiveVersion, buildNumber: null };
    }
    return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "current_policy", appVersion: effectiveVersion, buildNumber: effectiveBuild };
  }

  if (!boolEnv("LOCATION_CONSENT_LEGACY_ENABLED", true)) {
    return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "legacy_disabled", appVersion: effectiveVersion, buildNumber: effectiveBuild };
  }
  const cutoff = legacyCutoff();
  if (cutoff && now.getTime() >= cutoff.getTime()) {
    return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "legacy_cutoff_expired", appVersion: effectiveVersion, buildNumber: effectiveBuild };
  }

  // Build 5 did not expose a trustworthy build header to the API. The server-side
  // LocationDevice record therefore anchors the temporary exception to exactly
  // app version 1.1.1 plus a pre-existing v1 consent. A newer caller claiming an
  // older version cannot create a fresh v1 consent through this path.
  const exactLegacyClient =
    effectiveVersion === LEGACY_LOCATION_APP_VERSION &&
    storedVersion === LEGACY_LOCATION_APP_VERSION &&
    claimedBuild === null &&
    storedBuild === null &&
    context.hasExistingLegacyConsent === true;

  const acceptedBefore = legacyConsentAcceptedBefore();
  const consentedAt = context.legacyConsentedAt ? new Date(context.legacyConsentedAt) : null;
  const legacyConsentPredatesBoundary =
    !acceptedBefore || Boolean(consentedAt && Number.isFinite(consentedAt.getTime()) && consentedAt.getTime() < acceptedBefore.getTime());

  if (exactLegacyClient && legacyConsentPredatesBoundary) {
    return { requiredPolicyVersion: 1, legacyCompatibility: true, reason: "approved_legacy_client", appVersion: effectiveVersion, buildNumber: effectiveBuild };
  }

  return { requiredPolicyVersion: 2, legacyCompatibility: false, reason: "current_policy", appVersion: effectiveVersion, buildNumber: effectiveBuild };
}

export function isAcceptedLocationConsentVersion(requirement: ConsentRequirement, policyVersion: number): boolean {
  return policyVersion === requirement.requiredPolicyVersion;
}

