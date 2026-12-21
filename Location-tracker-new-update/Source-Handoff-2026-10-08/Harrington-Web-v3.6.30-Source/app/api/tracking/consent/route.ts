import { randomUUID } from "node:crypto";
import { AttendanceSession, LocationDevice, Notification, TrackingConsent, TrackingSession, User } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import {
  LOCATION_CONSENT_SUMMARY,
  LOCATION_CONSENT_VERSION,
  isAcceptedLocationConsentVersion,
  resolveDeviceConsent,
} from "@/lib/domain/location-consent";
import { jsonError, requestIp } from "@/lib/request";
import { TrackingConsentBody } from "@/lib/schemas";
import { parseJsonBody } from "@/lib/validation";
import { PERMISSIONS } from "@/lib/permissions";
import { logger } from "@/lib/logger";
import { createNotification, notifyUsers } from "@/lib/notify";
import { openOrRefreshTrackingIncident } from "@/lib/domain/tracking-incidents";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN);
    const url = new URL(request.url);
    const deviceId = String(url.searchParams.get("deviceId") || "").trim();
    if (!deviceId) {
      const consent = await TrackingConsent.findOne({
        employeeId: actor.id,
        policyVersion: LOCATION_CONSENT_VERSION,
        status: "ACTIVE",
      }).lean();
      return Response.json({
        policyVersion: LOCATION_CONSENT_VERSION,
        summary: LOCATION_CONSENT_SUMMARY,
        consent: consent ?? null,
      });
    }
    const { consent, requirement } = await resolveDeviceConsent({ employeeId: actor.id, deviceId, request });
    if (requirement.legacyCompatibility) {
      logger.info({ employeeId: actor.id, deviceId, route: "tracking-consent:get", policyVersion: 1 }, "Legacy location-consent compatibility used");
    }
    return Response.json({
      policyVersion: requirement.requiredPolicyVersion,
      currentPolicyVersion: LOCATION_CONSENT_VERSION,
      upgradeConsentRequired: requirement.requiredPolicyVersion !== LOCATION_CONSENT_VERSION,
      summary: LOCATION_CONSENT_SUMMARY,
      consent: consent ?? null,
    });
  } catch (error) {
    return jsonError(error, "Could not load location consent.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN);
    const body = await parseJsonBody(request, TrackingConsentBody);
    const resolved = await resolveDeviceConsent({
      employeeId: actor.id,
      deviceId: body.deviceId,
      request,
      appVersion: body.appVersion,
      buildNumber: body.buildNumber,
    });
    const requiredVersion = resolved.requirement.requiredPolicyVersion;
    if (["unknown_client", "malformed_client", "conflicting_client"].includes(resolved.requirement.reason)) {
      return Response.json({
        error: "A valid Harrington Field app version and build number are required before location consent can be recorded.",
        policyVersion: LOCATION_CONSENT_VERSION,
      }, { status: 409 });
    }
    const version = body.policyVersion ?? requiredVersion;
    if (!isAcceptedLocationConsentVersion(resolved.requirement, version)) {
      return Response.json({
        error: `Location policy version ${requiredVersion} is required for Harrington Field ${body.appVersion || resolved.device?.appVersion || "unknown"}.`,
        policyVersion: requiredVersion,
        currentPolicyVersion: LOCATION_CONSENT_VERSION,
      }, { status: 409 });
    }

    // A fresh policy-v1 acceptance is never created by the migration bridge.
    // Legacy access is only for an already-recorded valid v1 consent.
    if (version === 1 && !resolved.consent) {
      return Response.json({
        error: "This legacy client has no eligible pre-existing location consent. Upgrade Harrington Field and accept the current policy.",
        policyVersion: LOCATION_CONSENT_VERSION,
      }, { status: 409 });
    }

    const now = new Date();
    await LocationDevice.updateOne(
      { id: resolved.device?.id ?? randomUUID() },
      { $set: {
        employeeId: actor.id,
        deviceId: body.deviceId,
        platform: body.platform,
        appVersion: body.appVersion || resolved.device?.appVersion || "",
        buildNumber: body.buildNumber ?? resolved.device?.buildNumber ?? null,
        foregroundPermission: body.foregroundPermission,
        backgroundPermission: body.backgroundPermission,
        locationServicesEnabled: body.locationServicesEnabled,
        lastSeenAt: now,
      } },
      { upsert: true },
    );

    let consent = resolved.consent;
    if (body.action === "CONSENT") {
      if (!consent) {
        const displaced = await TrackingConsent.findOne({ employeeId: actor.id, policyVersion: version, status: "ACTIVE" }).lean();
        if (displaced && displaced.deviceId !== body.deviceId) {
          await TrackingConsent.updateOne(
            { id: displaced.id, status: "ACTIVE" },
            { $set: { status: "REVOKED", revokedAt: now } },
          );
          await audit({
            actorUserId: actor.id,
            action: "LOCATION_CONSENT_DEVICE_REPLACED",
            entityType: "TRACKING_CONSENT",
            entityId: displaced.id,
            detail: `Revoked policy version ${version} consent on the previously registered device before recording consent on the current device.`,
            ip: requestIp(request),
            userAgent: request.headers.get("user-agent"),
          });
        }
        const created = await TrackingConsent.create({
          id: randomUUID(),
          employeeId: actor.id,
          policyVersion: version,
          status: "ACTIVE",
          consentedAt: now,
          revokedAt: null,
          deviceId: body.deviceId,
          platform: body.platform,
          foregroundPermission: body.foregroundPermission,
          backgroundPermission: body.backgroundPermission,
          locationServicesEnabled: body.locationServicesEnabled,
          ip: requestIp(request),
          userAgent: String(request.headers.get("user-agent") || "").slice(0, 500),
        });
        consent = created.toObject();
        await audit({
          actorUserId: actor.id,
          action: "LOCATION_CONSENT_ACCEPTED",
          entityType: "TRACKING_CONSENT",
          entityId: created.toObject().id,
          detail: `Accepted location policy version ${version}.`,
          ip: requestIp(request),
          userAgent: request.headers.get("user-agent"),
          metadata: { deviceId: body.deviceId, platform: body.platform, appVersion: body.appVersion, buildNumber: body.buildNumber ?? null },
        });
      }
    } else if (!consent) {
      return Response.json({ error: "Location consent must be accepted first.", policyVersion: requiredVersion }, { status: 409 });
    }

    // Only refresh this phone's own consent row. A phone accepted through the
    // employee's consent on another phone must not take that row over.
    if (consent && consent.deviceId === body.deviceId) {
      await TrackingConsent.updateOne(
        { id: consent.id, status: "ACTIVE" },
        { $set: {
          platform: body.platform,
          foregroundPermission: body.foregroundPermission,
          backgroundPermission: body.backgroundPermission,
          locationServicesEnabled: body.locationServicesEnabled,
        } },
      );
    }

    let adminAlertRecorded = false;
    // "Allow all the time" is optional: the app records through a location
    // foreground service, so only location access and the GPS switch matter.
    const mandatoryLocationReady = body.foregroundPermission && body.locationServicesEnabled;
    const openAttendanceForEnforcement = body.action === "PERMISSION_STATUS"
      ? await AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean()
      : null;
    if (body.action === "PERMISSION_STATUS" && openAttendanceForEnforcement && (!mandatoryLocationReady || body.enforcementReason)) {
      const detectedAt = body.incidentDetectedAt ? new Date(body.incidentDetectedAt) : now;
      // A background task and the foreground resume hook may report the same
      // revoked permission a few milliseconds apart. Always bucket the client
      // timestamp so one access interruption produces one employee notice,
      // one administrator alert set and one audit entry—not notification spam.
      const incidentBucket = new Date(
        Math.floor(detectedAt.getTime() / (30 * 60_000)) * 30 * 60_000,
      ).toISOString();
      const incidentId = `${actor.id}:${body.deviceId}:${incidentBucket}`;
      const existingAlert = await Notification.findOne({
        entityType: "LOCATION_PERMISSION_INCIDENT",
        entityId: incidentId,
      }).lean();
      if (!existingAlert) {
        const administratorIds = (await User.find({
          status: "ACTIVE",
          $or: [
            { role: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
            { roleKey: { $in: ["SUPER_ADMIN", "ADMIN", "HR"] } },
          ],
        }).distinct("id")).filter((id) => id !== actor.id);
        const missing = [
          !body.foregroundPermission ? "precise location" : null,
          !body.locationServicesEnabled ? "Android Location services" : null,
        ].filter(Boolean).join(", ");
        const reliability = body.reliabilityEvidence;
        const openAttendance = openAttendanceForEnforcement;
        const activeTracking = openAttendance?.trackingSessionId
          ? await TrackingSession.findOne({ id: openAttendance.trackingSessionId, employeeId: actor.id }).lean()
          : null;
        const lastPosition = activeTracking?.lastReportedLocation;
        const positionSummary = lastPosition
          ? ` Last position ${lastPosition.latitude.toFixed(6)}, ${lastPosition.longitude.toFixed(6)} ±${Math.round(lastPosition.accuracy)}m captured ${new Date(lastPosition.capturedAt).toISOString()}.`
          : " No previous GPS point is recorded for the active session.";
        const reliabilitySummary = reliability
          ? ` Android API ${reliability.androidApiLevel}; battery optimization ${reliability.batteryOptimizationExempt ? "exempt" : "not exempt"}; background ${reliability.backgroundRestricted ? "restricted" : "allowed"}; recovery ${reliability.recoveryPending ? "pending" : "clear"}; last process exit ${reliability.lastProcessExit?.reason ?? "not reported"}.`
          : " Device reliability evidence was not available from this app build.";
        await openOrRefreshTrackingIncident({
          episodeKey: incidentId,
          employeeId: actor.id,
          deviceId: body.deviceId,
          attendanceSessionId: openAttendance?.id ?? null,
          trackingSessionId: activeTracking?.id ?? null,
          type: body.enforcementReason === "APP_PROCESS_STOPPED_DURING_WORK_SESSION" ? "SERVICE_STOPPED" : "PERMISSION_REVOKED",
          severity: "CRITICAL",
          reasonCode: body.enforcementReason || "REQUIRED_DEVICE_ACCESS_UNAVAILABLE",
          title: "Work-session device access interrupted",
          summary: `Required work-session device access became unavailable: ${missing || body.enforcementReason || "location access"}.`,
          startedAt: detectedAt,
          observedAt: now,
          evidence: {
            foregroundPermission: body.foregroundPermission,
            backgroundPermission: body.backgroundPermission,
            locationServicesEnabled: body.locationServicesEnabled,
            appVersion: body.appVersion,
            buildNumber: body.buildNumber ?? null,
            reliabilityEvidence: body.reliabilityEvidence ?? null,
            locationServiceRunning: body.reliabilityEvidence?.locationServiceRunning ?? null,
            batteryLevelPercent: body.reliabilityEvidence?.batteryLevelPercent ?? null,
            powerSaveMode: body.reliabilityEvidence?.powerSaveMode ?? null,
            lastReportedLocation: lastPosition ?? null,
          },
        });
        if (!mandatoryLocationReady) await createNotification({
          userId: actor.id,
          type: "MANDATORY_LOCATION_ACCESS_REQUIRED",
          title: "Work-session access requires attention",
          message: `Location sharing paused because Harrington Field could not access ${missing || body.enforcementReason || "location"}. Turn on Location for Harrington Field and it resumes automatically.`,
          priority: "HIGH",
          actionUrl: null,
          entityType: "LOCATION_PERMISSION_INCIDENT",
          entityId: incidentId,
          // The phone itself already shows "Turn on Location now".
          push: false,
        });
        if (administratorIds.length) {
          await notifyUsers(administratorIds, {
            type: "MANDATORY_LOCATION_ACCESS_UNAVAILABLE",
            title: "Work-session location access interrupted",
            message: `${actor.name} (${actor.employeeId || actor.email}) lost location access while checked in (${missing || body.enforcementReason || "work-session device access"}). Device ${body.deviceId}; app ${body.appVersion || "unknown"} (${body.buildNumber ?? "unknown"}).${reliabilitySummary}${positionSummary} Review the device status before the next sign-in. Detected ${detectedAt.toISOString()}.`,
            priority: "HIGH",
            actionUrl: "/?view=locations",
            entityType: "LOCATION_PERMISSION_INCIDENT",
            entityId: incidentId,
            push: { body: `${actor.name} is checked in, but the phone's ${body.locationServicesEnabled ? "location permission was removed" : "Location is off"}.` },
          });
          adminAlertRecorded = true;
        }
        await audit({
          actorUserId: actor.id,
          action: "MANDATORY_LOCATION_ACCESS_UNAVAILABLE",
          entityType: "LOCATION_DEVICE",
          entityId: body.deviceId,
          detail: `Mandatory Harrington Field location access was unavailable: ${missing || body.enforcementReason || "location access"}.`,
          ip: requestIp(request),
          userAgent: request.headers.get("user-agent"),
          metadata: {
            detectedAt: detectedAt.toISOString(),
            foregroundPermission: body.foregroundPermission,
            backgroundPermission: body.backgroundPermission,
            locationServicesEnabled: body.locationServicesEnabled,
            administratorRecipients: administratorIds.length,
            deviceId: body.deviceId,
            appVersion: body.appVersion,
            buildNumber: body.buildNumber ?? null,
            reliabilityEvidence: body.reliabilityEvidence ?? null,
            attendanceSessionId: openAttendance?.id ?? null,
            trackingSessionId: activeTracking?.id ?? null,
            lastReportedLocation: lastPosition ?? null,
          },
        });
      }
    }

    if (resolved.requirement.legacyCompatibility) {
      logger.info({ employeeId: actor.id, deviceId: body.deviceId, route: "tracking-consent:post", policyVersion: 1 }, "Legacy location-consent compatibility used");
    }

    return Response.json({
      ok: true,
      policyVersion: version,
      currentPolicyVersion: LOCATION_CONSENT_VERSION,
      upgradeConsentRequired: version !== LOCATION_CONSENT_VERSION,
      legacyCompatibility: resolved.requirement.legacyCompatibility,
      consentedAt: consent?.consentedAt ?? now,
      adminAlertRecorded,
    });
  } catch (error) {
    return jsonError(error, "Could not save location consent.");
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN);
    const active = await TrackingConsent.find({ employeeId: actor.id, status: "ACTIVE" }).lean();
    if (!active.length) return Response.json({ ok: true, revoked: false });
    const revokedAt = new Date();
    for (const consent of active) {
      await TrackingConsent.updateOne({ id: consent.id, status: "ACTIVE" }, { $set: { status: "REVOKED", revokedAt } });
      await audit({
        actorUserId: actor.id,
        action: "LOCATION_CONSENT_REVOKED",
        entityType: "TRACKING_CONSENT",
        entityId: consent.id,
        detail: `Revoked location policy version ${consent.policyVersion}.`,
        ip: requestIp(request),
        userAgent: request.headers.get("user-agent"),
      });
    }
    return Response.json({ ok: true, revoked: true, revokedAt, revokedVersions: active.map((item) => item.policyVersion) });
  } catch (error) {
    return jsonError(error, "Could not revoke location consent.");
  }
}
