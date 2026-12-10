import assert from "node:assert/strict";
import test from "node:test";
import { compareAppVersions, resolveConsentRequirement } from "../lib/domain/location-consent-policy.ts";

function legacy(overrides = {}) {
  return resolveConsentRequirement({
    appVersion: "",
    storedAppVersion: "1.1.1",
    storedBuildNumber: null,
    hasExistingLegacyConsent: true,
    legacyConsentedAt: new Date("2026-08-20T00:00:00Z"),
    now: new Date("2026-08-25T00:00:00Z"),
    ...overrides,
  });
}

test("semantic version comparison does not use lexicographic ordering", () => {
  assert.equal(compareAppVersions("1.1.10", "1.1.2"), 1);
  assert.equal(compareAppVersions("1.1.1", "1.1.2"), -1);
  assert.equal(compareAppVersions("1.1.2", "1.1.2"), 0);
  assert.equal(compareAppVersions("garbage", "1.1.2"), null);
});

test("build-5-equivalent server-known 1.1.1 device with valid v1 consent is temporarily allowed", () => {
  const requirement = legacy();
  assert.equal(requirement.requiredPolicyVersion, 1);
  assert.equal(requirement.legacyCompatibility, true);
  assert.equal(requirement.reason, "approved_legacy_client");
});

test("legacy 1.1.1 without existing v1 consent requires v2", () => {
  const requirement = legacy({ hasExistingLegacyConsent: false });
  assert.equal(requirement.requiredPolicyVersion, 2);
  assert.equal(requirement.legacyCompatibility, false);
});

test("v1.1.2+ requires v2 and a valid positive build number", () => {
  const current = resolveConsentRequirement({ appVersion: "1.1.2", buildNumber: 6, storedAppVersion: "1.1.1", hasExistingLegacyConsent: true });
  assert.equal(current.requiredPolicyVersion, 2);
  assert.equal(current.reason, "current_policy");
  const missingBuild = resolveConsentRequirement({ appVersion: "1.1.2", storedAppVersion: "1.1.1", hasExistingLegacyConsent: true });
  assert.equal(missingBuild.requiredPolicyVersion, 2);
  assert.equal(missingBuild.reason, "malformed_client");
});

test("unknown malformed and conflicting client metadata fail closed to v2", () => {
  assert.equal(resolveConsentRequirement({}).reason, "unknown_client");
  assert.equal(resolveConsentRequirement({ appVersion: "1.1", buildNumber: 6 }).reason, "malformed_client");
  assert.equal(resolveConsentRequirement({ appVersion: "1.1.2", buildNumber: "x" }).reason, "malformed_client");
  assert.equal(resolveConsentRequirement({ appVersion: "1.1.2", buildNumber: 6, metadataConflict: true }).reason, "conflicting_client");
});

test("legacy compatibility can be disabled centrally", () => {
  const before = process.env.LOCATION_CONSENT_LEGACY_ENABLED;
  process.env.LOCATION_CONSENT_LEGACY_ENABLED = "false";
  try {
    const requirement = legacy();
    assert.equal(requirement.requiredPolicyVersion, 2);
    assert.equal(requirement.reason, "legacy_disabled");
  } finally {
    if (before === undefined) delete process.env.LOCATION_CONSENT_LEGACY_ENABLED;
    else process.env.LOCATION_CONSENT_LEGACY_ENABLED = before;
  }
});

test("legacy compatibility obeys cutoff and accepted-before boundaries", () => {
  const oldCutoff = process.env.LOCATION_CONSENT_LEGACY_CUTOFF;
  const oldAccepted = process.env.LOCATION_CONSENT_LEGACY_ACCEPTED_BEFORE;
  try {
    process.env.LOCATION_CONSENT_LEGACY_CUTOFF = "2026-08-24T00:00:00Z";
    assert.equal(legacy().reason, "legacy_cutoff_expired");
    delete process.env.LOCATION_CONSENT_LEGACY_CUTOFF;
    process.env.LOCATION_CONSENT_LEGACY_ACCEPTED_BEFORE = "2026-08-19T00:00:00Z";
    assert.equal(legacy().requiredPolicyVersion, 2);
    process.env.LOCATION_CONSENT_LEGACY_ACCEPTED_BEFORE = "2026-08-21T00:00:00Z";
    assert.equal(legacy().requiredPolicyVersion, 1);
  } finally {
    if (oldCutoff === undefined) delete process.env.LOCATION_CONSENT_LEGACY_CUTOFF; else process.env.LOCATION_CONSENT_LEGACY_CUTOFF = oldCutoff;
    if (oldAccepted === undefined) delete process.env.LOCATION_CONSENT_LEGACY_ACCEPTED_BEFORE; else process.env.LOCATION_CONSENT_LEGACY_ACCEPTED_BEFORE = oldAccepted;
  }
});
