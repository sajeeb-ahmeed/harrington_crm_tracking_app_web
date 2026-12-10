# Location tracking compliance note

## Consent shown before permission prompts

> I understand that Harrington Field may record my work location in the background only while I am checked in and the team tracking policy permits it. Authorized managers may view current and historical work locations for the configured retention period. Android shows a persistent notification and iOS may show the blue location indicator. Check-out stops shift tracking, and device permissions remain under my control.

Acceptance is stored with copy version, timestamp, account and device identity,
and the resulting foreground/background permission states. Evidence is retained
both in the device compliance log and through the protected
`/api/tracking/consent` server contract.

## Policy boundary

The operational default must be `SHIFT_BOUNDED` on the server. The client does not hardcode or overwrite a mode; it reads the server configuration on launch, background location wake, geofence transition, and a one-minute policy timer while the app process is active. Every mode also requires the active checked-in tracking session demanded by the upload contract.

`WORK_HOURS_GEOFENCE` uses the server timezone, weekdays, time window, and geofence list. Overnight time windows are supported. When checked in but outside both work hours and zones, full tracking stops; low-power geofence-only standby may continue solely to detect a permitted zone entry.

## Transparency and control

- Home displays check-in state, today's working time, and a clear sentence stating whether background work location is active.
- Check-out stops shift acquisition immediately; operating-system location permissions remain independently revocable by the employee in device settings.
- Check-out stops policy tracking and clears the Android foreground service after pending session points are synchronized.
- Android notification copy: `Harrington Field · tracking on — Work location is being recorded under your team's policy.`
- iOS usage copy explains background collection is limited to checked-in work under the team policy. The expected system blue indicator is disclosed.

## Store permission justifications

### Apple App Store

Harrington Field uses Always location to record an authenticated field employee's work route when an active CRM attendance session and the employer's visible tracking policy both permit it. Collection continues with the screen locked while the operating system permits background execution. The app shows the active state, explains the iOS indicator, queues offline, and stops collection at check-out or outside policy bounds. Device permission remains independently revocable. Server-controlled time and movement thresholds reduce unnecessary updates.

### Google Play

Background location is core to the employee-facing field attendance and coverage feature. It is activated only after explicit disclosure and consent, an active check-in, and the server policy. A persistent foreground-service notification is displayed during collection. Users stop shift collection by checking out and may independently revoke permission in Android settings. `FOREGROUND_SERVICE_LOCATION`, fine/coarse/background location, and notification access are used only for that visible feature.

## Data and security

- Access and rotating refresh tokens are stored only through `expo-secure-store`; passwords are never stored.
- Location points are stored in the app's private SQLite database only while pending upload.
- Each point retains its original session identifier and timestamp. No session reassignment occurs.
- Successful 2xx batch resolution removes only submitted rows. Offline, 409, and transient server failures do not delete points.
- The server remains authoritative for access control, retention, movement thresholding, idempotency, and zone detection.

This document is implementation guidance, not legal advice. Deployment owners should align employee notices, retention, lawful basis, labor requirements, and privacy policy with each operating jurisdiction.
