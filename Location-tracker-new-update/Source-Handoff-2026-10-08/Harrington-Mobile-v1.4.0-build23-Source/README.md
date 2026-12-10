# Harrington Field

Policy-bounded field-location client for the Harrington CRM. This is an Expo SDK 57 native app; it does not run correctly in Expo Go because Expo background location requires a development or production build.

## Configuration

1. Copy `.env.example` to `.env`.
2. Set `EXPO_PUBLIC_BASE_URL` to the CRM origin reachable from the physical device, for example `http://192.168.1.25:3000`. Do not use `localhost` for a physical device.
3. Keep the committed EAS project ID unless ownership is intentionally migrated. The current project is `@mohamedsajib/harrington-field` (`1ad5f42c-4e37-487d-86ee-a1c59d3bc6ba`).

Development uses the private `.env` base URL; EAS preview/production profiles use `https://marketing.harrington.international`. No credentials are committed, and the location implementation uses the license-free Expo Location and TaskManager modules. The app uses the native auth contract and sends `X-Client-Platform: native`; all non-auth requests use a bearer access token. The rotating refresh token returned by every refresh is saved immediately.

## Install and development build

Use Node 22.13 or newer.

```sh
npm install
npx expo prebuild
npx eas-cli build --profile development --platform android
npx expo start --dev-client
```

For signed APK, AAB, and IPA profiles, see `INSTALLERS.md` and `../docs/QA-AND-RELEASE.md`. The build commands validate the CRM URL before creating a distributable artifact.

For iOS, build on EAS or macOS with the `development` profile. When a config plugin, permission, or native dependency changes, rebuild the development client; restarting Metro is not sufficient.

## Permission flow

The app shows and records explicit first-run consent before requesting any operating-system permission. It then requests foreground and background/Always location access. These are mandatory for an authenticated field work session; if they are denied or later revoked, the app signs the employee out and records the supported operational incident flow.

- Android: foreground-service notification remains visible while points are being recorded.
- iOS: Always usage is disclosed and the system may show the blue location indicator.
- Server-controlled time and movement thresholds reduce unnecessary updates.

## Work-call behavior

Version 1.4.0 uses Android Telecom/ConnectionService plus high-priority push
delivery so supported devices can ring and show company-call controls while the
app is backgrounded or the screen is locked. Android may require the employee to
enable the Harrington phone account once after accepting the disclosure. The app
does not read personal call history or place carrier calls. Cloudflare TURN is
used when peers cannot connect directly, and active calls attempt an ICE restart
when the device changes networks.

## Tracking behavior

The client never chooses its own tracking mode. It reads `/api/tracking/config` and requires an active session from `/api/attendance?page=1&limit=1` before recording uploadable points.

- `SHIFT_BOUNDED`: tracks only for the checked-in session.
- `WORK_HOURS_GEOFENCE`: tracks only for a checked-in session and while inside configured hours and/or a configured geofence. Outside those policy bounds, geofence-only standby may remain active so zone entry can wake the policy evaluator; it does not enqueue trail points.
- Expo Location runs the platform background-location task. `intervalSeconds` and `minimumMovementMeters` become its time and distance filters.
- Each SQLite row stores the original `trackingSessionId`. Batches are oldest-first, at most 300 points, and all rows in a successful 2xx batch are removed. `409` and network failures preserve the rows.
- Exponential retry backs off to 60 seconds. Expo task callbacks reconcile policy and upload while the operating system permits background execution.
- A user force-stop always ends location delivery. On Android, a terminated app is not automatically restarted by location or geofence events; the employee must reopen Harrington Field after force-stop or reboot. Vendor-specific recent-app behavior can vary.
- Check-out is written to the local SQLite action queue first, stops native location tasks immediately, drains retained points when possible, and closes the server session with an idempotency key. Offline checkout retries after connectivity or app restart without duplicating the attendance transition.

Check-out stops shift tracking and the Android foreground service after the final location and queued work records have synchronized. The operating system remains the user&apos;s control point for revoking location permission.

## Android foreground-service safeguard

Expo Location 57.0.14 (reviewed for Harrington Field v1.1.3) can restore a persisted foreground-location task while
Android is still processing an APK update. Its unpatched service promotes
itself only after an asynchronous bind, which can miss Android's foreground
service deadline and terminate the app. `npm install` runs
`scripts/patch-expo-location-android.mjs` to make that promotion synchronous and
to defer package-update restoration until the app is foregrounded.
`package.json` also lists `expo-location` under
`expo.autolinking.android.buildFromSource`; without that opt-out, Expo SDK 57
would link its precompiled AAR and ignore the patched Kotlin source.

The patch intentionally verifies the exact `expo-location` version and fails a
future installation if the native source changes. After upgrading Expo, review
the upstream implementation, update or remove the patch, run
`npm run verify:native-patch`, and rebuild the native binary. Restarting Metro
or publishing JavaScript alone cannot apply this native correction.

## Verification on a physical device

1. Sign in, accept consent, grant foreground and Always/background location.
2. Check in and confirm the Android notification (or expected iOS indicator), `CHECKED IN` state, and running today-time counter.
3. Move beyond the server distance threshold; confirm the CRM receives a newer authorized location.
4. Enable airplane mode and move for 20 minutes; confirm local records are retained using diagnostic logs.
5. Restore connectivity while still checked in; confirm one or more batches return 2xx and the CRM receives the retained records.
6. Background the UI while checked in and confirm collection/upload continues. Then force-stop, confirm collection stops as required by the OS, reopen the app, and confirm policy reconciliation resumes.
7. Check out online and offline; confirm the foreground notification clears immediately, the offline action later synchronizes once, and no new points are captured after the local checkout.
8. Run a representative eight-hour shift and capture OS battery diagnostics for the release checklist.

Live end-to-end testing still requires the deployment base URL and a non-production test employee account.

## Files of interest

- `src/tracking/policy.ts`: timezone-aware policy evaluation and geofence math.
- `src/tracking/service.ts`: Expo location tasks, foreground service, geofencing, and policy reconciliation.
- `src/tracking/queue.ts`: WAL-mode SQLite queue and local compliance/runtime records.
- `src/tracking/uploader.ts`: bounded batching and exponential retry.
- `scripts/patch-expo-location-android.mjs`: verified Android foreground-service crash safeguard applied during dependency installation.
- `COMPLIANCE.md`: disclosure and store-review text.
- `REQUESTED-BACKEND-CHANGES.md`: non-assumed backend gaps and optional improvements.
