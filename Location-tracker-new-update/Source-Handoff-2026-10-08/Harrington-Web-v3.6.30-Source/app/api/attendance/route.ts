import { closeLeftoverTracking } from "@/lib/domain/tracking-progress";
import { locationOffMinutes } from "@/lib/domain/location-off";
import { randomUUID } from "node:crypto";
import { AttendanceSession, TrackingSession, User } from "@/db/models";
import { withTransaction } from "@/db/mysql";
import { AccessError, getActor, requirePermission } from "@/lib/auth";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { anchorGeoToEventTime, businessDate, LIVE_LOCATION_INTERVAL_SECONDS, locationSettings, trackingConfig, zoneForPoint } from "@/lib/geo";
import { audit } from "@/lib/audit";
import { emitRealtime } from "@/lib/realtime";
import { boundedPage, jsonError, parsePositiveInt } from "@/lib/request";
import { attendanceDurationMinutes } from "@/lib/domain/attendance-duration";
import { writeCheckpoint } from "@/lib/domain/checkpoint-tracking";
import { resolveDeviceConsent } from "@/lib/domain/location-consent";
import { configuredBusinessTimeZone } from "@/lib/domain/business-time";
import { recoverTrackingIncidents } from "@/lib/domain/tracking-incidents";

export const runtime = "nodejs";

const OFFLINE_CHECKOUT_WINDOW_MS = 7 * 24 * 60 * 60_000;

type Actor = Awaited<ReturnType<typeof getActor>>;
type CheckInBody = {
  location?: { placeLabel?: string | null; positionSource?: "gps" | "network" | "unknown"; speedMetersPerSecond?: number | null; headingDegrees?: number | null };
};
type CheckInGeo = { latitude: number; longitude: number; accuracy: number; capturedAt: Date };

function isDuplicateError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: unknown; errno?: unknown };
  return value.code === 1062 || value.code === "ER_DUP_ENTRY" || value.errno === 1062 || value.code === 11000;
}

// Same phone checking in again (app reinstalled, data cleared, a retry after a
// dropped response): continue the open session. If its tracking session is
// missing, start a new one instead of refusing the check-in.
async function resumeOnSameDevice(input: {
  actor: Actor;
  existing: { id: string; trackingSessionId?: string | null; deviceId?: string | null };
  deviceId: string;
  geo: CheckInGeo;
  body: CheckInBody;
  userAgent: string;
}) {
  const { actor, existing, deviceId, geo, body } = input;
  let tracking = existing.trackingSessionId
    ? await TrackingSession.findOne({ id: existing.trackingSessionId, employeeId: actor.id, status: "ACTIVE" }).lean()
    : null;
  const resumed = await withTransaction(async (session) => {
    const stillOpen = await AttendanceSession.findOne({ id: existing.id, employeeId: actor.id, status: "OPEN" }).session(session).lean();
    if (!stillOpen) return null;
    if (!tracking) {
      const settings = await locationSettings();
      const trackingId = randomUUID();
      await closeLeftoverTracking(actor.id, existing.id, new Date());
      await TrackingSession.create([{
        id: trackingId,
        employeeId: actor.id,
        attendanceSessionId: existing.id,
        status: "ACTIVE",
        startedAt: geo.capturedAt,
        stoppedAt: null,
        intervalSeconds: LIVE_LOCATION_INTERVAL_SECONDS,
        minimumMovementMeters: settings.minimumMovementMeters,
        lastLocation: geo,
        lastReportedLocation: geo,
        lastHeartbeatAt: geo.capturedAt,
        lastPersistedAt: geo.capturedAt,
        lastZoneId: null,
        lastZoneName: null,
      }], { session });
      tracking = await TrackingSession.findOne({ id: trackingId }).session(session).lean();
    } else {
      await TrackingSession.updateOne(
        { id: tracking.id, employeeId: actor.id, status: "ACTIVE" },
        { $set: { lastReportedLocation: geo, lastHeartbeatAt: geo.capturedAt } },
        { session },
      );
    }
    const updated = await AttendanceSession.findOneAndUpdate(
      { id: existing.id, employeeId: actor.id, status: "OPEN" },
      { $set: { deviceId: deviceId || existing.deviceId || null, trackingSessionId: tracking?.id ?? null } },
      { new: true, session, runValidators: true },
    );
    // Closed a moment ago (a checkout raced this check-in): the caller starts
    // a fresh session instead of failing.
    if (!updated) return null;
    return updated.toObject();
  });
  if (!resumed) return null;
  if (!tracking) return null;
  try {
    await writeCheckpoint({
      employeeId: actor.id,
      attendanceSessionId: resumed.id,
      trackingSessionId: tracking.id,
      source: "MANUAL_PING",
      location: {
        ...geo,
        placeLabel: body.location?.placeLabel,
        positionSource: body.location?.positionSource ?? "unknown",
        foreground: true,
        speedMetersPerSecond: body.location?.speedMetersPerSecond ?? null,
        headingDegrees: body.location?.headingDegrees ?? null,
        reason: "Work session restored on its registered device.",
      },
      userAgent: input.userAgent,
      allowHistorical: true,
    });
  } catch {
    // The session is already restored; a rejected restore point is not fatal.
  }
  await audit({ actorUserId: actor.id, action: "ATTENDANCE_SESSION_RESUME", entityType: "ATTENDANCE", entityId: resumed.id, detail: "Restored the existing work session on its registered device.", metadata: { deviceId, trackingSessionId: tracking.id } });
  emitRealtime("attendance:update", { employeeId: actor.id, action: "RESUME", attendance: resumed, transferred: false }, [`attendance:${actor.id}`]);
  emitRealtime("location:update", { employeeId: actor.id, source: "MANUAL_PING", ...geo }, [`location:${actor.id}`]);
  return Response.json({
    attendance: resumed,
    tracking: { id: tracking.id, intervalSeconds: tracking.intervalSeconds, minimumMovementMeters: tracking.minimumMovementMeters },
    resumed: true,
    transferred: false,
  });
}

// Attendance checkpoints above 100 m accuracy require a reason. Field phones
// indoors or on network positioning routinely report 100-2000 m, and the mobile
// app never sent one, so check-in failed with a generic 500 on those devices.
function attendanceCheckpointReason(
  notes: string | undefined,
  accuracy: number,
  action: "check-in" | "check-out",
  clockAdjusted: boolean,
): string | undefined {
  const supplied = String(notes || "").trim();
  if (supplied) return supplied;
  const parts: string[] = [];
  if (accuracy > 100) parts.push(`Device reported an approximate position (±${Math.round(accuracy)} m) at ${action}.`);
  if (clockAdjusted) parts.push("Device clock or cached fix was outside tolerance; server event time recorded.");
  return parts.length ? parts.join(" ") : undefined;
}

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_VIEW);
    const url = new URL(request.url);
    const page = parsePositiveInt(url.searchParams.get("page"), 1, 100000);
    const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 100);
    const scopedIds = await scopedEmployeeIds(actor, { includeInactive: true });
    const requestedUserId = url.searchParams.get("userId");
    if (requestedUserId && !scopedIds.includes(requestedUserId)) return Response.json({ error: "Employee is outside your authorized scope." }, { status: 403 });
    const filter: Record<string, unknown> = { employeeId: requestedUserId || { $in: scopedIds } };
    const status = url.searchParams.get("status");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (status && status !== "ALL") filter.status = status;
    if (from || to) filter.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    // Sort, page and count in MySQL when it evaluates the whole filter; the
    // generic path loads every matching session into Node.
    const pushedTotal = await AttendanceSession.countPushedAttendance(filter);
    const total = pushedTotal ?? await AttendanceSession.countDocuments(filter);
    const safePage = boundedPage(page, total, limit);
    const generatedAt = new Date();
    const timeZone = await configuredBusinessTimeZone();
    const todayDate = businessDate(generatedAt, timeZone);
    const [rows, users, active, todayRows] = await Promise.all([
      (pushedTotal != null
        ? AttendanceSession.pagePushedAttendanceByCheckIn(filter, (safePage - 1) * limit, limit).then((page) => page ?? [])
        : AttendanceSession.find(filter).sort({ checkInTime: -1 }).skip((safePage - 1) * limit).limit(limit).lean()),
      User.find({ id: { $in: scopedIds } }).select("id name employeeId role photoKey location department designation").lean(),
      AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean(),
      AttendanceSession.find({ employeeId: actor.id, date: todayDate }).select("id date status closureType checkInTime checkOutTime workingDurationMinutes").sort({ checkInTime: -1 }).lean(),
    ]);
    const tracking = active?.trackingSessionId
      ? await TrackingSession.findOne({ id: active.trackingSessionId, employeeId: actor.id, status: "ACTIVE" }).select("id intervalSeconds minimumMovementMeters status").lean()
      : null;
    const userMap = new Map(users.map((user) => [user.id, user]));
    const withLiveDuration = <T extends { status?: string; checkInTime?: Date; checkOutTime?: Date | null; workingDurationMinutes?: number }>(row: T) => ({
      ...row,
      workingDurationMinutes: attendanceDurationMinutes(row, generatedAt.getTime()),
    });
    const todayWorkingSeconds = todayRows.reduce((sum, row) => {
      const start = row.checkInTime ? new Date(row.checkInTime).getTime() : Number.NaN;
      const end = row.checkOutTime
        ? new Date(row.checkOutTime).getTime()
        : row.status === "OPEN"
          ? generatedAt.getTime()
          : Number.NaN;
      if (Number.isFinite(start) && Number.isFinite(end)) {
        return sum + Math.max(0, Math.floor((end - start) / 1_000));
      }
      return sum + Math.max(0, Math.floor(Number(row.workingDurationMinutes) || 0) * 60);
    }, 0);
    return Response.json({
      generatedAt: generatedAt.toISOString(),
      attendance: rows.map((row) => ({ ...withLiveDuration(row), locationOffMinutes: locationOffMinutes(row, generatedAt), employee: userMap.get(row.employeeId) || null })),
      active: active ? withLiveDuration(active) : null,
      tracking,
      today: {
        date: todayDate,
        workingSeconds: todayWorkingSeconds,
        checkedIn: Boolean(active),
        activeSince: active?.checkInTime ?? null,
        activeSessionId: active?.id ?? null,
        deviceId: active?.deviceId ?? null,
        sessions: todayRows.map((row) => {
          const start = new Date(row.checkInTime).getTime();
          const end = row.checkOutTime ? new Date(row.checkOutTime).getTime() : row.status === "OPEN" ? generatedAt.getTime() : start;
          return {
            id: row.id,
            status: row.status,
            closureType: row.closureType ?? "MANUAL",
            checkInTime: row.checkInTime,
            checkOutTime: row.checkOutTime ?? null,
            workingSeconds: Math.max(0, Math.floor((end - start) / 1_000)),
          };
        }),
      },
      pagination: { page: safePage, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return jsonError(error, "Could not load attendance.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    // Parse defensively: malformed JSON, a non-object body or non-string ids
    // used to throw (HTTP 500) or reach the database filter as query objects
    // such as {"$ne": null}.
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
    }
    const input = raw as Record<string, unknown>;
    const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
    for (const key of ["deviceId", "attendanceSessionId", "idempotencyKey", "occurredAt", "action", "notes"]) {
      if (input[key] != null && typeof input[key] !== "string") {
        return Response.json({ error: `${key} must be a string.` }, { status: 400 });
      }
    }
    if (input.location != null && (typeof input.location !== "object" || Array.isArray(input.location))) {
      return Response.json({ error: "location must be an object." }, { status: 400 });
    }
    if (text(input.idempotencyKey, 1000).length > 128 || text(input.deviceId, 1000).length > 128 || text(input.attendanceSessionId, 1000).length > 128) {
      return Response.json({ error: "Identifier is too long." }, { status: 400 });
    }
    const body = {
      action: text(input.action, 40),
      location: input.location as {
        latitude: number;
        longitude: number;
        accuracy: number;
        capturedAt?: string;
        placeLabel?: string | null;
        positionSource?: "gps" | "network" | "unknown";
        foreground?: boolean;
        speedMetersPerSecond?: number | null;
        headingDegrees?: number | null;
      } | undefined,
      occurredAt: text(input.occurredAt, 64) || undefined,
      enableTracking: input.enableTracking === false ? false : undefined,
      notes: text(input.notes, 1000),
      deviceId: text(input.deviceId, 128),
      attendanceSessionId: text(input.attendanceSessionId, 128) || undefined,
      idempotencyKey: text(input.idempotencyKey, 128),
    };
    const action = String(body.action || "").toUpperCase();
    const nativeClient = ["native", "android", "ios"].includes(String(request.headers.get("x-client-platform") || "").toLowerCase());
    const deviceId = String(body.deviceId || "").trim();
    const idempotencyKey = String(body.idempotencyKey || "").trim();
    if (action === "CHECK_IN") {
      requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKIN);
      // The attendance record uses the server's clock. The app may send a cached
      // GPS fix up to two minutes old; using its timestamp as the check-in time
      // made quick check-out/check-in rounds start before the previous session
      // ended, double-counting working time.
      const checkInAt = new Date();
      const { clockAdjusted: checkInClockAdjusted, ...geo } = anchorGeoToEventTime(body.location || ({} as never), checkInAt);
      const existing = await AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean();
      if (existing && idempotencyKey && existing.checkInIdempotencyKey === idempotencyKey) {
        const existingTracking = existing.trackingSessionId
          ? await TrackingSession.findOne({ id: existing.trackingSessionId, status: "ACTIVE" }).lean()
          : null;
        return Response.json({ attendance: existing, tracking: existingTracking, idempotent: true });
      }
      if (idempotencyKey && !(existing && existing.checkInIdempotencyKey === idempotencyKey)) {
        // A late retry of a check-in that already happened and was since
        // checked out. Do not silently check the employee in again, and do not
        // leak the database's "duplicate identity" error.
        const used = await AttendanceSession.findOne({ checkInIdempotencyKey: idempotencyKey }).lean();
        if (used) {
          return Response.json({ error: "This check-in was already recorded and has since been checked out. Tap Check in to start a new session.", alreadyCheckedOut: true, attendance: used.employeeId === actor.id ? used : null }, { status: 409 });
        }
      }
      if (nativeClient) {
        if (!deviceId) throw new AccessError("Device identity is required.", 400);
        // Consent is the only server-side precondition. Permission flags
        // ("Allow all the time", GPS switch) used to be enforced here from the
        // device's last report: a stale or racing report, an "Approximate"
        // grant or an OEM that never exposes "Allow all the time" made check-in
        // fail on some phones. The app runs a location foreground service, so
        // those flags are recorded for administrators but never block work.
        const { device, consent, requirement } = await resolveDeviceConsent({ employeeId: actor.id, deviceId, request });
        if (!consent) throw new AccessError(`Accept work-location policy version ${requirement.requiredPolicyVersion} before checking in.`, 412);
        if (requirement.legacyCompatibility && device) {
          await audit({ actorUserId: actor.id, action: "LOCATION_CONSENT_LEGACY_COMPAT", entityType: "LOCATION_DEVICE", entityId: device.id, detail: "Allowed Harrington Field 1.1.1 under the temporary policy-v1 compatibility bridge." });
        }
      }
      if (existing && !nativeClient) return Response.json({ error: "You already have an open attendance session." }, { status: 409 });
      const sameDevice = Boolean(existing && (!existing.deviceId || existing.deviceId === deviceId));
      if (existing && sameDevice) {
        const resumed = await resumeOnSameDevice({ actor, existing, deviceId, geo, body, userAgent: request.headers.get("user-agent") || "" });
        if (resumed) return resumed;
        // The session was checked out while this check-in was in flight; fall
        // through and start a new one.
      }
      // One device at a time: checking in on a new phone checks the previous
      // phone out (its session is closed now) and starts a fresh session here,
      // so the dashboard always shows the latest device's location.
      const switchedFrom = existing && !sameDevice ? existing : null;
      const [settings, timeZone] = await Promise.all([locationSettings(), configuredBusinessTimeZone()]);
      // Baseline the tracking session's zone at check-in so a later exit fires.
      const { geofences } = await trackingConfig();
      const startZone = zoneForPoint(geo, geofences);
      const attendanceId = randomUUID();
      const trackingId = body.enableTracking === false ? null : randomUUID();
      let switched: { id: string; deviceId: string | null; trackingSessionId: string | null; checkOutTime: Date } | null = null;
      let result;
      try {
        result = await withTransaction(async (session) => {
          if (switchedFrom) {
            const previousTracking = switchedFrom.trackingSessionId
              ? await TrackingSession.findOne({ id: switchedFrom.trackingSessionId, employeeId: actor.id }).session(session)
              : null;
            const closedAt = new Date(Math.max(checkInAt.getTime(), new Date(switchedFrom.checkInTime).getTime()));
            const lastPosition = previousTracking?.lastReportedLocation ?? null;
            const closed = await AttendanceSession.findOneAndUpdate(
              { id: switchedFrom.id, employeeId: actor.id, status: "OPEN" },
              { $set: {
                status: "CLOSED",
                closureType: "DEVICE_SWITCH",
                checkOutTime: closedAt,
                checkOutLocation: lastPosition
                  ? { latitude: lastPosition.latitude, longitude: lastPosition.longitude, accuracy: lastPosition.accuracy, capturedAt: lastPosition.capturedAt }
                  : null,
                workingDurationMinutes: Math.max(0, Math.round((closedAt.getTime() - new Date(switchedFrom.checkInTime).getTime()) / 60_000)),
              } },
              { new: true, session, runValidators: true },
            );
            if (closed?.trackingSessionId) {
              await TrackingSession.updateOne(
                { id: closed.trackingSessionId, employeeId: actor.id, status: "ACTIVE" },
                { $set: { status: "STOPPED", stoppedAt: closedAt } },
                { session },
              );
            }
            if (closed) switched = { id: closed.id, deviceId: closed.deviceId ?? null, trackingSessionId: closed.trackingSessionId ?? null, checkOutTime: closedAt };
          }
          const [attendance] = await AttendanceSession.create([{
            id: attendanceId,
            employeeId: actor.id,
            date: businessDate(checkInAt, timeZone),
            checkInTime: checkInAt,
            checkInLocation: geo,
            checkOutTime: null,
            checkOutLocation: null,
            status: "OPEN",
            workingDurationMinutes: 0,
            trackingSessionId: trackingId,
            deviceId: deviceId || null,
            checkInIdempotencyKey: idempotencyKey || null,
            notes: String(body.notes || "").trim().slice(0, 1000),
          }], { session });
          await closeLeftoverTracking(actor.id, attendanceId, checkInAt);
          if (trackingId) await TrackingSession.create([{
            id: trackingId,
            employeeId: actor.id,
            attendanceSessionId: attendanceId,
            status: "ACTIVE",
            startedAt: checkInAt,
            stoppedAt: null,
            intervalSeconds: LIVE_LOCATION_INTERVAL_SECONDS,
            minimumMovementMeters: settings.minimumMovementMeters,
            lastLocation: geo,
            lastReportedLocation: geo,
            lastHeartbeatAt: geo.capturedAt,
            lastPersistedAt: geo.capturedAt,
            lastZoneId: startZone?.id ?? null,
            lastZoneName: startZone?.name ?? null,
          }], { session });
          await writeCheckpoint({
            employeeId: actor.id,
            attendanceSessionId: attendanceId,
            trackingSessionId: trackingId,
            source: "ATTENDANCE_CHECKIN",
            location: {
              ...geo,
              placeLabel: body.location?.placeLabel,
              positionSource: body.location?.positionSource ?? "unknown",
              foreground: body.location?.foreground !== false,
              speedMetersPerSecond: body.location?.speedMetersPerSecond ?? null,
              headingDegrees: body.location?.headingDegrees ?? null,
              reason: attendanceCheckpointReason(body.notes, geo.accuracy, "check-in", checkInClockAdjusted),
            },
            userAgent: request.headers.get("user-agent") || "",
            // The fix was already checked against the request's arrival time
            // (anchorGeoToEventTime). Re-checking freshness here, after
            // database work or deadlock retries on a busy server, failed
            // valid check-ins with HTTP 500.
            allowHistorical: true,
          });
          return attendance.toObject();
        });
      } catch (error) {
        // Two taps (or two phones) racing: the unique "one open session per
        // employee" slot rejected the second insert. Answer with the session
        // that won instead of an error.
        if (!isDuplicateError(error)) throw error;
        const winner = await AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN" }).lean();
        if (!winner) throw error;
        if (!nativeClient || (winner.deviceId && winner.deviceId !== deviceId)) {
          return Response.json({ error: "Another check-in for this account was just recorded. Refresh and try again." }, { status: 409 });
        }
        const resumedWinner = await resumeOnSameDevice({ actor, existing: winner, deviceId, geo, body, userAgent: request.headers.get("user-agent") || "" });
        if (resumedWinner) return resumedWinner;
        return Response.json({ error: "Your check-in is being updated. Tap Check in again." }, { status: 409 });
      }
      const switchedSession = switched as { id: string; deviceId: string | null; trackingSessionId: string | null; checkOutTime: Date } | null;
      if (switchedSession) {
        await audit({
          actorUserId: actor.id,
          action: "ATTENDANCE_DEVICE_SWITCH",
          entityType: "ATTENDANCE",
          entityId: switchedSession.id,
          detail: "Checked out automatically because the employee checked in on another device.",
          metadata: { previousDeviceId: switchedSession.deviceId, deviceId, newAttendanceSessionId: attendanceId },
        });
        if (switchedSession.deviceId) {
          await recoverTrackingIncidents({
            employeeId: actor.id,
            deviceId: switchedSession.deviceId,
            recoveredAt: switchedSession.checkOutTime,
            evidence: { reason: "WORK_SESSION_DEVICE_SWITCHED", attendanceSessionId: switchedSession.id, replacementDeviceId: deviceId },
          });
        }
        emitRealtime("attendance:update", { employeeId: actor.id, action: "CHECK_OUT", reason: "DEVICE_SWITCH", attendanceSessionId: switchedSession.id, deviceId: switchedSession.deviceId }, [`attendance:${actor.id}`]);
        // Tell the replaced phone directly so it stops sharing at once instead
        // of on its next upload (it is subscribed to its own user room).
        emitRealtime("work-session:ended", { reason: "DEVICE_SWITCH", attendanceSessionId: switchedSession.id, deviceId: switchedSession.deviceId ?? null }, [`user:${actor.id}`]);
      }
      await audit({ actorUserId: actor.id, action: "ATTENDANCE_CHECK_IN", entityType: "ATTENDANCE", entityId: attendanceId, detail: `Checked in with ${Math.round(geo.accuracy)}m reported accuracy.` });
      if (trackingId) await audit({ actorUserId: actor.id, action: "LOCATION_TRACKING_START", entityType: "TRACKING_SESSION", entityId: trackingId, detail: `Started policy-bounded field tracking at a ${LIVE_LOCATION_INTERVAL_SECONDS}-second base interval.` });
      emitRealtime("attendance:update", { employeeId: actor.id, action: "CHECK_IN", attendance: result }, [`attendance:${actor.id}`]);
      emitRealtime("location:update", { employeeId: actor.id, source: "ATTENDANCE_CHECKIN", ...geo }, [`location:${actor.id}`]);
      return Response.json({
        attendance: result,
        tracking: trackingId ? { id: trackingId, intervalSeconds: LIVE_LOCATION_INTERVAL_SECONDS, minimumMovementMeters: settings.minimumMovementMeters } : null,
        ...(switchedSession ? { switchedFromDevice: true, previousAttendanceSessionId: switchedSession.id } : {}),
      }, { status: 201 });
    }

    if (action === "CHECK_OUT") {
      requirePermission(actor, PERMISSIONS.ATTENDANCE_CHECKOUT);
      if (idempotencyKey) {
        const completed = await AttendanceSession.findOne({ employeeId: actor.id, checkOutIdempotencyKey: idempotencyKey, status: "CLOSED" }).lean();
        if (completed) return Response.json({ attendance: completed, idempotent: true });
      }
      // Checkout must never strand the employee. When the requested session is
      // already closed (checked out from another phone, a device switch, or the
      // day-end job) answer "already checked out" instead of an error, so the
      // phone stops sharing location and clears its queue.
      const openAttendanceNow = await AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN", ...(body.attendanceSessionId ? { id: body.attendanceSessionId } : {}) }).lean();
      if (!openAttendanceNow) {
        const closed = body.attendanceSessionId
          ? await AttendanceSession.findOne({ id: body.attendanceSessionId, employeeId: actor.id }).lean()
          : await AttendanceSession.findOne({ employeeId: actor.id, status: "CLOSED" }).sort({ checkOutTime: -1 }).lean();
        return Response.json({ attendance: closed ?? null, alreadyCheckedOut: true });
      }
      const receivedAt = new Date();
      // A handset clock that runs ahead must not strand an offline checkout in
      // the device queue forever: future times are recorded as server time.
      const reportedCheckoutAt = body.occurredAt
        ? new Date(body.occurredAt)
        : body.location?.capturedAt ? new Date(body.location.capturedAt) : receivedAt;
      let requestedCheckoutAt = Number.isFinite(reportedCheckoutAt.getTime()) && reportedCheckoutAt.getTime() <= receivedAt.getTime()
        ? reportedCheckoutAt
        : receivedAt;
      if (requestedCheckoutAt.getTime() < receivedAt.getTime() - OFFLINE_CHECKOUT_WINDOW_MS) {
        requestedCheckoutAt = receivedAt;
      }
      const result = await withTransaction(async (session) => {
        const openAttendance = await AttendanceSession.findOne({ employeeId: actor.id, status: "OPEN", ...(body.attendanceSessionId ? { id: body.attendanceSessionId } : {}) }).session(session);
        if (!openAttendance) return null;
        // A clock running behind can report a checkout before the server-recorded
        // check-in. Record the receipt time instead of rejecting the checkout.
        const checkoutAt = requestedCheckoutAt.getTime() < openAttendance.checkInTime.getTime()
          ? receivedAt
          : requestedCheckoutAt;
        // A malformed final fix must not block checkout: record it without one.
        let anchored: ReturnType<typeof anchorGeoToEventTime> | null = null;
        if (body.location) {
          try { anchored = anchorGeoToEventTime(body.location, checkoutAt, 10 * 60_000); } catch { anchored = null; }
        }
        const geo = anchored ? { latitude: anchored.latitude, longitude: anchored.longitude, accuracy: anchored.accuracy, capturedAt: anchored.capturedAt } : null;
        const duration = Math.round((checkoutAt.getTime() - openAttendance.checkInTime.getTime()) / 60_000);
        const attendance = await AttendanceSession.findOneAndUpdate(
          { id: openAttendance.id, employeeId: actor.id, status: "OPEN" },
          { $set: { checkOutTime: checkoutAt, checkOutLocation: geo, status: "CLOSED", closureType: "MANUAL", workingDurationMinutes: duration, checkOutIdempotencyKey: idempotencyKey || null } },
          { new: true, session, runValidators: true },
        );
        if (!attendance) return null;
        if (attendance.trackingSessionId) {
          await TrackingSession.updateOne(
            { id: attendance.trackingSessionId, employeeId: actor.id, status: "ACTIVE" },
            { $set: { status: "STOPPED", stoppedAt: checkoutAt, ...(geo ? { lastLocation: geo } : {}) } },
            { session },
          );
        }
        try {
          if (geo) await writeCheckpoint({
            employeeId: actor.id,
            attendanceSessionId: attendance.id,
            trackingSessionId: attendance.trackingSessionId,
            source: "ATTENDANCE_CHECKOUT",
            location: {
              ...geo,
              placeLabel: body.location?.placeLabel,
              positionSource: body.location?.positionSource ?? "unknown",
              foreground: body.location?.foreground !== false,
              speedMetersPerSecond: body.location?.speedMetersPerSecond ?? null,
              headingDegrees: body.location?.headingDegrees ?? null,
              reason: attendanceCheckpointReason(body.notes, geo.accuracy, "check-out", Boolean(anchored?.clockAdjusted)),
            },
            userAgent: request.headers.get("user-agent") || "",
            // Offline checkouts legitimately synchronize after the two-minute
            // live-checkpoint freshness window.
            allowHistorical: true,
          });
        } catch {
          // The checkout itself is what matters; a rejected final point is skipped.
        }
        return { attendance: attendance.toObject(), duration, trackingSessionId: attendance.trackingSessionId, checkoutAt, geo };
      });
      if (!result) {
        const closed = await AttendanceSession.findOne({ id: openAttendanceNow.id, employeeId: actor.id }).lean();
        return Response.json({ attendance: closed ?? null, alreadyCheckedOut: true });
      }
      await audit({ actorUserId: actor.id, action: "ATTENDANCE_CHECK_OUT", entityType: "ATTENDANCE", entityId: result.attendance.id, detail: `Checked out after ${result.duration} minutes.` });
      await recoverTrackingIncidents({
        employeeId: actor.id,
        deviceId: result.attendance.deviceId ?? deviceId ?? null,
        recoveredAt: new Date(result.attendance.checkOutTime || result.checkoutAt),
        evidence: { reason: "WORK_SESSION_CLOSED", attendanceSessionId: result.attendance.id, checkOutAt: new Date(result.attendance.checkOutTime || result.checkoutAt).toISOString() },
      });
      if (result.trackingSessionId) await audit({ actorUserId: actor.id, action: "LOCATION_TRACKING_STOP", entityType: "TRACKING_SESSION", entityId: result.trackingSessionId, detail: "Stopped active-browser tracking during check-out." });
      emitRealtime("attendance:update", { employeeId: actor.id, action: "CHECK_OUT", attendance: result.attendance }, [`attendance:${actor.id}`]);
      emitRealtime("work-session:ended", { reason: "CHECK_OUT", attendanceSessionId: result.attendance?.id ?? null, deviceId: null }, [`user:${actor.id}`]);
      if (result.geo) emitRealtime("location:update", { employeeId: actor.id, source: "ATTENDANCE_CHECKOUT", ...result.geo }, [`location:${actor.id}`]);
      return Response.json({ attendance: result.attendance });
    }

    return Response.json({ error: "Unsupported attendance action." }, { status: 400 });
  } catch (error) {
    return jsonError(error, "Could not update attendance.");
  }
}
