# Harrington Field: sign-in and check-in reliability fixes (7 Dec 2026)

Source: `Source-Handoff-2026-10-08` (Mobile v1.4.0 build 23 and Web v3.6.30). The original zips are kept beside the folders and work as the baseline for comparison.

## Why it worked on some phones and failed on others

| # | Problem | Phones affected | Fix |
|---|---|---|---|
| 1 | Check-in was rejected with a generic "Could not update attendance" (HTTP 500) whenever GPS accuracy was worse than 100 m, because the app never sent the "reason" the server requires | Indoors, budget phones, Wi-Fi/cell positioning | Server writes the reason automatically (`app/api/attendance/route.ts`) |
| 2 | A phone clock that was more than 2 minutes off caused check-in to fail every time | Phones with a manual or wrong clock | Server records server time for check-in/out (`lib/geo.ts` `anchorGeoToEventTime`) |
| 3 | An offline checkout that synced more than 2 minutes later failed, and a fast-running clock left the checkout stuck in the queue, so the employee could never check in again | Anyone who checked out offline | Server accepts it (`allowHistorical`, time clamped). The app retries once without the device time on a 400 (`attendanceSync.ts`) |
| 4 | One point with a bad timestamp failed the whole location batch, so the queue stayed stuck forever | Phones with a wrong clock | Only that point is rejected permanently (`locations/batch/route.ts`); the app also corrects for clock offset using the server `Date` header (`src/api/clock.ts`) |
| 5 | A single GPS sample with speed > 200 or heading > 360 blocked every later upload | Phones with GNSS glitches | Out-of-range values are not sent (`service.ts`) |
| 6 | GPS lookup used BestForNavigation with a 10-second limit and a strict 60 s / 150 m cache, so "GPS not available" was common | Indoors, slow GPS | Four stages: recent cache → High 15 s → Balanced 10 s → cache up to 15 min (`permissions.ts` `getCheckPoint`) |
| 7 | The GPS error was replaced with "Review the required device permissions", which sent people to Settings for nothing | All | The real message is shown |
| 8 | The permission state was reported fire-and-forget just before CHECK_IN, so the first tap often got 412 | Right after granting "Allow all the time" | Permission state is reported first (in parallel with GPS), and a 412 triggers one retry |
| 9 | If battery optimization wasn't exempted, sign-in and check-in were blocked. On Xiaomi/Oppo/Vivo that screen often doesn't open, so the app waited 90 seconds | Xiaomi, Oppo, Vivo, Realme | Best-effort only: never blocks, returns within 3 s if no screen appears, asks again at most every 12 hours |
| 10 | On some OEM builds, opening the battery settings screen threw `ActivityNotFoundException` and crashed the app | Some OEMs | `WorkSessionServiceModule.kt` `tryStart` (never throws) |
| 11 | A permission or Location-service hiccup signed the employee out (after login, on consent, or mid-session) | All | No sign-out. Recording pauses, a "Fix location access" button appears, and recording resumes automatically. The incident is still reported to admins |
| 12 | When the app restarted in the background, the running location service was stopped and restarted, and Android 12+ refuses that, so tracking stopped silently | Android 12+ | The running service is adopted instead of restarted (`startLocationUpdates`) |
| 13 | The 6-second network timeout was too short on 2G/EDGE | Slow networks | 15 s by default; check-in uses 20 s |
| 14 | The handoff zip had no `src/storage/` folder, so the app could not be built | — | Copied from `Harrington_Field_Mobile/src/storage` (the rest of `src` is identical) |

The consent text was also updated to match: "signs out" now reads "pauses work-session recording".

## Verification
- Mobile: `tsc --noEmit` passes; 21/21 behavioral tests pass; production source audit 48/48 pass (3 audit assertions were updated to the new behavior).
- Web: `tsc --noEmit` passes; eslint is clean on the changed files; behavioral tests pass 85/87. The 2 failures need a live MySQL database (`DB_USER`) and are unrelated to these changes. The new `tests/behavioral-attendance-clock-tolerance.test.mjs` passes 4/4.
- **Not verified on a physical device.** Testing on real Xiaomi, Samsung and Oppo phones is still needed.

## Release
1. **Deploy the web server first.** Fixes 1–4 live on the server, so existing apps benefit without an update.
2. Mobile JS changes can go out as an OTA update on runtime 1.4.0 (`npm run update:production`).
3. Fix 10 (Kotlin) needs a new native build: raise `versionCode` to 24 in `app.config.js`, then `npm run build:android:production-apk`.
