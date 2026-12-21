import { locationOffMinutes } from "@/lib/domain/location-off";
import { AttendanceSession, Client, LocationDevice, LocationPlace, TrackingSession, User, Visit } from "@/db/models";
import { getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { boundedPage, jsonError, parsePositiveInt, requestIp } from "@/lib/request";
import { buildHourlyHistory } from "@/lib/domain/checkpoint-tracking";
import { countLocationRows, latestLocationsForEmployees, locationRows } from "@/lib/domain/location-store";
import { trackingConfig, zoneForPoint } from "@/lib/geo";
import { attendanceDurationMinutes } from "@/lib/domain/attendance-duration";
import { configuredBusinessTimeZone } from "@/lib/domain/business-time";
import { assessDeviceSync, assessLocationQuality } from "@/lib/domain/tracking-telemetry";
import { detectDwellSegments } from "@/lib/domain/dwell-detection";
import { assessDeviceReliability } from "@/lib/domain/device-reliability";
import { defaultWorkSession, sessionRoutePoints } from "@/lib/domain/session-route";
import { currentPlaceForPosition } from "@/lib/domain/current-place";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.LOCATION_VIEW);
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") || "current";
    const scopedIds = await scopedEmployeeIds(actor);
    if (mode === "current") {
      const [latest, users, activeAttendance, devices, activeTracking] = await Promise.all([
        latestLocationsForEmployees(scopedIds),
        User.find({ id: { $in: scopedIds }, status: "ACTIVE" }).select("id name employeeId role roleKey photoKey location territory designation department lastActiveAt").lean(),
        AttendanceSession.find({ employeeId: { $in: scopedIds }, status: "OPEN" }).lean(),
        LocationDevice.find({ employeeId: { $in: scopedIds } }).sort({ lastSeenAt: -1 }).lean(),
        TrackingSession.find({ employeeId: { $in: scopedIds }, status: "ACTIVE" }).select("id employeeId lastPlaceId lastReportedLocation lastHeartbeatAt lastServerReceiptAt lastSequenceNumber contiguousSequenceNumber missingSequenceNumbers lastQuality").lean(),
      ]);
      const latestMap = new Map(latest.map((item) => [item._id, item.location]));
      const attendanceMap = new Map(activeAttendance.map((item) => [item.employeeId, item]));
      const trackingMap = new Map(activeTracking.map((item) => [item.id, item]));
      const deviceMap = new Map<string, typeof devices[number]>();
      for (const device of devices) if (!deviceMap.has(device.employeeId)) deviceMap.set(device.employeeId, device);
      const deviceByIdentity = new Map(devices.map((device) => [`${device.employeeId}:${device.deviceId}`, device]));
      const currentPlaceIds = [...new Set([
        ...latest.map((item) => item.location.placeId),
        ...activeTracking.map((item) => item.lastPlaceId),
      ].filter((value): value is string => Boolean(value)))];
      const currentPlaces = currentPlaceIds.length
        ? await LocationPlace.find({ id: { $in: currentPlaceIds } }).lean()
        : [];
      const currentPlaceMap = new Map(currentPlaces.map((place) => [place.id, place]));
      const { geofences } = await trackingConfig();
      if (url.searchParams.get("audit") === "true" && scopedIds.some((employeeId) => employeeId !== actor.id)) {
        await audit({
          actorUserId: actor.id,
          action: "LOCATION_CURRENT_VIEW",
          entityType: "LOCATION",
          entityId: "authorized-scope",
          detail: `Viewed current or last-known location status for ${users.length} authorized employee(s).`,
          dedupeWindowMs: 5 * 60_000,
          ip: requestIp(request),
          userAgent: request.headers.get("user-agent"),
          metadata: { mode: "current", employeeCount: users.length, result: "allowed" },
        });
      }
      return Response.json({ syncCursor: new Date().toISOString(), geofences, employees: users.map((user) => {
        const persistedLocation = latestMap.get(user.id) || null;
        const attendance = attendanceMap.get(user.id) ?? null;
        const tracking = attendance?.trackingSessionId
          ? trackingMap.get(attendance.trackingSessionId) ?? null
          : null;
        const lastLocation = tracking?.lastReportedLocation
          ? { ...tracking.lastReportedLocation, id: `live-${tracking.id}`, source: "HEARTBEAT", quality: tracking.lastQuality ?? undefined, receivedAt: tracking.lastServerReceiptAt ?? undefined }
          : persistedLocation;
        const zone = zoneForPoint(lastLocation, geofences);
        const device = attendance?.deviceId
          ? deviceByIdentity.get(`${user.id}:${attendance.deviceId}`) ?? null
          : deviceMap.get(user.id) ?? null;
        const heartbeatAt = tracking?.lastHeartbeatAt || lastLocation?.capturedAt || null;
        const syncAssessment = assessDeviceSync({
          checkedIn: Boolean(attendance),
          lastHealthAt: device?.lastHealthAt || device?.lastSeenAt,
          lastCapturedAt: heartbeatAt,
          foregroundPermission: device?.foregroundPermission,
          backgroundPermission: device?.backgroundPermission,
          locationServicesEnabled: device?.locationServicesEnabled,
          serviceRunning: device?.serviceRunning,
          batteryOptimizationExempt: device?.batteryOptimizationExempt,
          backgroundRestricted: device?.backgroundRestricted,
          recoveryPending: device?.recoveryPending,
          queueDepth: device?.queueDepth,
        });
        const locationQuality = lastLocation ? assessLocationQuality({
          accuracy: lastLocation.accuracy,
          capturedAt: lastLocation.capturedAt,
          receivedAt: tracking?.lastServerReceiptAt || device?.lastServerReceiptAt || new Date(),
          isMocked: "isMocked" in lastLocation && lastLocation.isMocked === true,
        }) : null;
        const deviceReliability = assessDeviceReliability({ checkedIn: Boolean(attendance), device });
        // Attendance and reporting health are deliberately separate. An employee
        // can remain checked in while their handset temporarily stops syncing;
        // the UI labels that condition as "No recent sync", never as attendance
        // being offline.
        const trackingHealth = !attendance
          ? "checked_out"
          : !device?.foregroundPermission
            ? "permission_denied"
            : !device.locationServicesEnabled
              ? "gps_disabled"
              : device.backgroundRestricted || device.batteryOptimizationExempt === false
                ? "background_restricted"
                : device.serviceRunning === false
                  ? "service_stopped"
                  : syncAssessment.state === "OFFLINE"
                    ? "offline"
                    : syncAssessment.state === "DELAYED"
                      ? "delayed"
                      : syncAssessment.state === "RECOVERING"
                        ? "recovering"
                        : syncAssessment.state === "LIVE"
                          ? "live"
                          : "attention";
        const placeId = tracking?.lastReportedLocation
          ? tracking.lastPlaceId || persistedLocation?.placeId || null
          : persistedLocation?.placeId || null;
        const storedPlace = placeId ? currentPlaceMap.get(placeId) ?? null : null;
        const currentPlace = currentPlaceForPosition(lastLocation, storedPlace, zone);
        return {
          ...user,
          lastLocation,
          currentZone: zone ? { id: zone.id, name: zone.name } : null,
          currentPlace,
          attendance: attendance ? {
            id: attendance.id,
            status: attendance.status,
            checkInTime: attendance.checkInTime,
            workingDurationMinutes: attendanceDurationMinutes(attendance),
            locationOffMinutes: locationOffMinutes(attendance),
            locationOffNowMinutes: attendance.locationOffSince ? Math.max(1, Math.round((Date.now() - new Date(attendance.locationOffSince).getTime()) / 60_000)) : null,
          } : null,
          trackingHealth,
          deviceReliability,
          trackingDiagnostics: {
            state: syncAssessment.state,
            reason: syncAssessment.reason,
            signalAgeSeconds: Number.isFinite(syncAssessment.ageSeconds) ? syncAssessment.ageSeconds : null,
            capturedAt: heartbeatAt,
            receivedAt: tracking?.lastServerReceiptAt || device?.lastServerReceiptAt || null,
            quality: tracking?.lastQuality || locationQuality?.quality || null,
            pointAgeSeconds: locationQuality?.pointAgeSeconds ?? null,
            sequenceNumber: tracking?.lastSequenceNumber ?? device?.lastSequenceNumber ?? null,
            acknowledgedSequence: tracking?.contiguousSequenceNumber ?? device?.lastAcknowledgedSequence ?? null,
            missingSequenceCount: tracking?.missingSequenceNumbers?.length ?? device?.missingSequenceCount ?? 0,
            queueDepth: device?.queueDepth ?? 0,
          },
          device: device ? {
            platform: device.platform,
            appVersion: device.appVersion,
            buildNumber: device.buildNumber ?? null,
            manufacturer: device.manufacturer ?? null,
            modelName: device.modelName ?? null,
            osVersion: device.osVersion ?? null,
            foregroundPermission: device.foregroundPermission,
            backgroundPermission: device.backgroundPermission,
            locationServicesEnabled: device.locationServicesEnabled,
            notificationsEnabled: device.notificationsEnabled ?? null,
            locationOffReminders: device.locationOffReminders ?? 0,
            lastSeenAt: device.lastSeenAt,
            lastHealthAt: device.lastHealthAt ?? null,
            lastCapturedAt: device.lastCapturedAt ?? null,
            lastServerReceiptAt: device.lastServerReceiptAt ?? null,
            queueDepth: device.queueDepth ?? 0,
            oldestQueuedAt: device.oldestQueuedAt ?? null,
            lastAcknowledgedSequence: device.lastAcknowledgedSequence ?? null,
            missingSequenceCount: device.missingSequenceCount ?? 0,
            recoveryArchiveDepth: device.recoveryArchiveDepth ?? 0,
            serviceRunning: device.serviceRunning ?? null,
            appState: device.appState ?? "unknown",
            batteryOptimizationExempt: device.batteryOptimizationExempt ?? null,
            backgroundRestricted: device.backgroundRestricted ?? null,
            recoveryPending: device.recoveryPending ?? null,
            androidApiLevel: device.androidApiLevel ?? null,
            lastBootAt: device.lastBootAt ?? null,
            lastRecoveredAt: device.lastRecoveredAt ?? null,
            batteryLevelPercent: device.batteryLevelPercent ?? null,
            powerSaveMode: device.powerSaveMode ?? null,
          } : null,
        };
      }) });
    }

    requirePermission(actor, PERMISSIONS.LOCATION_HISTORY);
    const employeeId = url.searchParams.get("employeeId") || actor.id;
    if (!scopedIds.includes(employeeId)) return Response.json({ error: "Employee is outside your authorized location scope." }, { status: 403 });
    const employee = await User.findOne({ id: employeeId }).select("id name employeeId role photoKey designation department").lean();
    if (!employee) return Response.json({ error: "Employee was not found." }, { status: 404 });

    if (mode === "sessions") {
      const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
      const limit = parsePositiveInt(url.searchParams.get("limit"), 12, 50);
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const status = url.searchParams.get("status");
      const sessionFilter: Record<string, unknown> = { employeeId };
      if (from || to) sessionFilter.date = { ...(from ? { $gte: from.slice(0, 10) } : {}), ...(to ? { $lte: to.slice(0, 10) } : {}) };
      if (status && status !== "ALL") sessionFilter.status = status;
      const total = await AttendanceSession.countDocuments(sessionFilter);
      const safePage = boundedPage(page, total, limit);
      const attendanceRows = await AttendanceSession.find(sessionFilter)
        .sort({ checkInTime: -1 })
        .skip((safePage - 1) * limit)
        .limit(limit)
        .lean();
      const attendanceIds = attendanceRows.map((session) => session.id);
      const trackingRows = attendanceIds.length
        ? await TrackingSession.find({ employeeId, attendanceSessionId: { $in: attendanceIds } })
          .select("id attendanceSessionId status startedAt stoppedAt")
          .lean()
        : [];
      const trackingByAttendance = new Map(trackingRows.map((session) => [session.attendanceSessionId, session]));
      const pointCounts = await Promise.all(attendanceRows.map(async (session) => {
        const directCount = await countLocationRows({ employeeId, attendanceSessionId: session.id });
        if (directCount) return directCount;
        const legacyTrackingId = trackingByAttendance.get(session.id)?.id || session.trackingSessionId || null;
        return legacyTrackingId ? countLocationRows({ employeeId, trackingSessionId: legacyTrackingId }) : 0;
      }));
      const sessions = attendanceRows.map((attendance, index) => {
        const tracking = trackingByAttendance.get(attendance.id) ?? null;
        return {
          id: attendance.id,
          attendanceSessionId: attendance.id,
          trackingSessionId: tracking?.id || attendance.trackingSessionId || null,
          status: attendance.status,
          trackingStatus: tracking?.status || (attendance.status === "OPEN" ? "ACTIVE" : "STOPPED"),
          date: attendance.date,
          checkInTime: attendance.checkInTime,
          checkOutTime: attendance.checkOutTime,
          startedAt: tracking?.startedAt || attendance.checkInTime,
          stoppedAt: tracking?.stoppedAt || attendance.checkOutTime,
          closureType: attendance.closureType || "MANUAL",
          workingDurationMinutes: attendanceDurationMinutes(attendance),
          locationOffMinutes: locationOffMinutes(attendance),
          pointCount: pointCounts[index],
        };
      });
      const defaultSession = defaultWorkSession(sessions);
      return Response.json({
        employee,
        sessions,
        defaultSessionId: defaultSession?.id || null,
        pagination: { page: safePage, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    }

    if (mode !== "history" && mode !== "session-route") {
      return Response.json({ error: "Unsupported location view mode." }, { status: 400 });
    }

    let attendanceSessionId = url.searchParams.get("attendanceSessionId");
    let attendance = attendanceSessionId
      ? await AttendanceSession.findOne({ id: attendanceSessionId, employeeId }).lean()
      : null;
    if (!attendanceSessionId) {
      const candidates = await AttendanceSession.find({ employeeId })
        .sort({ checkInTime: -1 })
        .limit(50)
        .lean();
      attendance = defaultWorkSession(candidates);
      attendanceSessionId = attendance?.id || null;
    }
    if (!attendanceSessionId || !attendance) {
      return Response.json({ error: "No work session is available for this employee." }, { status: 404 });
    }
    const timeZone = await configuredBusinessTimeZone();

    const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
    const limit = parsePositiveInt(url.searchParams.get("limit"), 100, 500);
    const source = url.searchParams.get("source");
    const trackingSession = await TrackingSession.findOne({
      employeeId,
      $or: [
        { attendanceSessionId: attendance.id },
        ...(attendance.trackingSessionId ? [{ id: attendance.trackingSessionId }] : []),
      ],
    }).select("id attendanceSessionId status startedAt stoppedAt").lean();
    let storedSessionLocations = await locationRows({ employeeId, attendanceSessionId }, { order: "asc" });
    const legacyTrackingId = trackingSession?.id || attendance.trackingSessionId || null;
    if (!storedSessionLocations.length && legacyTrackingId) {
      storedSessionLocations = await locationRows({ employeeId, trackingSessionId: legacyTrackingId }, { order: "asc" });
    }
    const allSessionLocations = storedSessionLocations.map((point) => point.attendanceSessionId
      ? point
      : { ...point, attendanceSessionId: attendance.id });
    const filteredSessionLocations = source && source !== "ALL"
      ? allSessionLocations.filter((point) => point.source === source)
      : allSessionLocations;
    const total = filteredSessionLocations.length;
    const safePage = boundedPage(page, total, limit);
    const locations = filteredSessionLocations.slice((safePage - 1) * limit, safePage * limit);
    const placeIds = [...new Set(locations.map((point) => point.placeId).filter((value): value is string => Boolean(value)))];
    const visitIds = [...new Set(locations.map((point) => point.visitId).filter((value): value is string => Boolean(value)))];
    const [places, visits] = await Promise.all([
      LocationPlace.find({ id: { $in: placeIds } }).lean(),
      Visit.find({ id: { $in: visitIds } }).lean(),
    ]);
    const clients = await Client.find({ id: { $in: [...new Set(visits.map((visit) => visit.clientId))] } }).lean();
    const placeMap = new Map(places.map((place) => [place.id, place]));
    const visitMap = new Map(visits.map((visit) => [visit.id, visit]));
    const clientMap = new Map(clients.map((client) => [client.id, client]));
    const enriched = locations.map((point) => {
      const visit = point.visitId ? visitMap.get(point.visitId) : null;
      return { ...point, place: point.placeId ? placeMap.get(point.placeId) ?? null : null, clientName: visit ? clientMap.get(visit.clientId)?.businessName ?? null : null };
    });
    await audit({
      actorUserId: actor.id,
      action: "LOCATION_HISTORY_VIEW",
      entityType: "USER",
      entityId: employeeId,
      detail: `Viewed ${locations.length} authorized points from one work session.`,
      dedupeWindowMs: 5 * 60_000,
      ip: requestIp(request),
      userAgent: request.headers.get("user-agent"),
      metadata: { mode: "history", view: "session-route", employeeId, attendanceSessionId, source: source || "ALL", result: "allowed", pointCount: locations.length },
    });
    if (url.searchParams.get("granularity") === "hour") {
      const allValidatedRoutePoints = sessionRoutePoints(allSessionLocations, attendance.id, Number.MAX_SAFE_INTEGER);
      const routePoints = sessionRoutePoints(allSessionLocations, attendance.id);
      const pageHourly = buildHourlyHistory({
        locations: enriched,
        attendanceWindows: [{ checkIn: new Date(Number.NaN), checkOut: null }],
        timeZone,
      });
      const fullHistory = buildHourlyHistory({
        locations: allValidatedRoutePoints.map((point) => ({ ...point, place: null, clientName: null })),
        checkIn: attendance.checkInTime,
        checkOut: attendance.checkOutTime,
        attendanceWindows: [{ checkIn: attendance.checkInTime, checkOut: attendance.checkOutTime }],
        timeZone,
      });
      const dwellSegments = detectDwellSegments(allSessionLocations);
      const session = {
        id: attendance.id,
        attendanceSessionId: attendance.id,
        trackingSessionId: trackingSession?.id || attendance.trackingSessionId || null,
        status: attendance.status,
        trackingStatus: trackingSession?.status || (attendance.status === "OPEN" ? "ACTIVE" : "STOPPED"),
        date: attendance.date,
        checkInTime: attendance.checkInTime,
        checkOutTime: attendance.checkOutTime,
        startedAt: trackingSession?.startedAt || attendance.checkInTime,
        stoppedAt: trackingSession?.stoppedAt || attendance.checkOutTime,
        closureType: attendance.closureType || "MANUAL",
        workingDurationMinutes: attendanceDurationMinutes(attendance),
        pointCount: allSessionLocations.length,
      };
      const gapHours = fullHistory.hours.filter((hour) => Boolean(hour.gap));
      return Response.json({
        employee,
        session,
        hours: [...pageHourly.hours.filter((hour) => !hour.gap), ...gapHours].sort((left, right) => left.hour.localeCompare(right.hour)),
        daySummary: fullHistory.daySummary,
        dwellSegments,
        routePoints,
        routePointCount: allValidatedRoutePoints.length,
        routeSampled: routePoints.length < allValidatedRoutePoints.length,
        pagination: { page: safePage, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    }
    return Response.json({ employee, session: attendance, locations: enriched, pagination: { page: safePage, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } });
  } catch (error) {
    return jsonError(error, "Could not load location data.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.LOCATION_LIVE);
    void actor;
    return Response.json({
      error: "Continuous browser location writes have been retired. Use business-event checkpoints or the foreground-only /api/locations/checkpoint heartbeat.",
    }, { status: 410 });
  } catch (error) {
    return jsonError(error, "Could not process the retired location endpoint.");
  }
}
