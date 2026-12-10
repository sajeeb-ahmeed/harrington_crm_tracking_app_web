import { LocationDevice, TrackingConsent } from "@/db/models";
import { LEGACY_LOCATION_CONSENT_VERSION, resolveConsentRequirement } from "@/lib/domain/location-consent-policy";

export * from "@/lib/domain/location-consent-policy";

type ClientRelease = { appVersion: string; buildNumber: string | null };

export function requestClientRelease(request: Request): ClientRelease {
  return {
    appVersion: String(request.headers.get("x-harrington-app-version") || "").trim(),
    buildNumber: request.headers.get("x-harrington-build-number"),
  };
}

function normalizedBuild(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function releaseMetadataConflict(requestRelease: ClientRelease, bodyAppVersion?: string | null, bodyBuildNumber?: string | number | null): boolean {
  const bodyVersion = String(bodyAppVersion ?? "").trim();
  const headerVersion = requestRelease.appVersion;
  if (headerVersion && bodyVersion && headerVersion !== bodyVersion) return true;

  const headerBuild = normalizedBuild(requestRelease.buildNumber);
  const bodyBuild = normalizedBuild(bodyBuildNumber);
  if (headerBuild && bodyBuild && headerBuild !== bodyBuild) return true;
  return false;
}

export async function resolveDeviceConsent(input: {
  employeeId: string;
  deviceId: string;
  request?: Request;
  appVersion?: string | null;
  buildNumber?: string | number | null;
  now?: Date;
}) {
  const device = await LocationDevice.findOne({ employeeId: input.employeeId, deviceId: input.deviceId }).lean();
  const legacyConsent = await TrackingConsent.findOne({
    employeeId: input.employeeId,
    deviceId: input.deviceId,
    policyVersion: LEGACY_LOCATION_CONSENT_VERSION,
    status: "ACTIVE",
  }).lean();
  const requestRelease = input.request ? requestClientRelease(input.request) : { appVersion: "", buildNumber: null };
  const bodyVersion = String(input.appVersion ?? "").trim();
  const bodyBuild = input.buildNumber ?? null;
  const metadataConflict = releaseMetadataConflict(requestRelease, bodyVersion, bodyBuild);

  // Header metadata is attached automatically by v1.1.2+ on every request, so it
  // wins when present. Build 5 predates those headers and is resolved from the
  // consent payload (on consent/permission calls) or the server-stored device
  // record (on batch/check-in calls). A disagreement is fail-closed.
  const assertedAppVersion = requestRelease.appVersion || bodyVersion;
  const assertedBuildNumber = requestRelease.buildNumber ?? bodyBuild;

  const requirement = resolveConsentRequirement({
    appVersion: assertedAppVersion,
    buildNumber: assertedBuildNumber,
    storedAppVersion: device?.appVersion,
    storedBuildNumber: device?.buildNumber,
    hasExistingLegacyConsent: Boolean(legacyConsent),
    legacyConsentedAt: legacyConsent?.consentedAt ?? null,
    metadataConflict,
    now: input.now,
  });
  let consent = await TrackingConsent.findOne({
    employeeId: input.employeeId,
    deviceId: input.deviceId,
    policyVersion: requirement.requiredPolicyVersion,
    status: "ACTIVE",
  }).lean();
  if (!consent) {
    // Only one consent row per employee can be ACTIVE, so accepting the policy
    // on phone B revoked phone A. Switching back to phone A then failed with
    // 412, and if phone A re-accepted, phone B lost its consent in turn and its
    // location uploads failed: two phones knocked each other out. The employee
    // has accepted this policy version; a phone that accepted it before stays
    // accepted. A phone that never accepted it still has to accept once.
    const employeeConsent = await TrackingConsent.findOne({
      employeeId: input.employeeId,
      policyVersion: requirement.requiredPolicyVersion,
      status: "ACTIVE",
    }).lean();
    const acceptedOnThisDevice = employeeConsent
      ? await TrackingConsent.findOne({
        employeeId: input.employeeId,
        deviceId: input.deviceId,
        policyVersion: requirement.requiredPolicyVersion,
      }).lean()
      : null;
    if (employeeConsent && acceptedOnThisDevice) consent = employeeConsent;
  }
  return { device, consent, requirement, legacyConsent };
}
