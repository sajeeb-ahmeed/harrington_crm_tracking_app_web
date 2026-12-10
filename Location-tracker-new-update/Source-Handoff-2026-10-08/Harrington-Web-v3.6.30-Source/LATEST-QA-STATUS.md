# Reliability follow-up — 8 October 2026

Status: scoped source fixes, emulator QA and Android production OTA publication complete; NOT all-device certified.

## Fixed

- Tracking now listens for usable network reconnects and Wi-Fi/cellular handover, with duplicate-event suppression and logout cleanup. Does not wait only for the 60-second policy timer.
- Recovery GPS wait has a 12-second deadline and one shared native request. Reverse-geocoding has a 4-second recovery deadline with coordinate fallback. A stale recovery cannot enqueue into a session that was checked out while awaiting GPS. The deadline does not claim to cancel the underlying OS GPS request.
- Shared chat/calling socket keeps its object/listeners when a same-account access token rotates. Previously opening another consumer could disconnect and replace the socket while CallProvider retained the old object. Late auth recovery no longer reconnects a released socket.
- Native transport retry now recognizes cancelled-request, REFUSED_STREAM and missing SETTINGS-preface failures. Explicit caller cancellation still exits without retry; 401/403/409/429 are not amplified.
- Native photo/file uploads have a 120-second deadline and AbortSignal cancellation, without automatically replaying a potentially committed upload.
- Profile Save rejects blank names before offline-queue handling and guards simultaneous submissions.
- Busy-call decline acknowledgement is bounded and rejected promises are handled.

## Evidence

- Mobile behavioral regression tests: 21 pass, 0 fail, including reconnect deduplication/logout, GPS deadline, socket preservation after token rotation, native HTTP/2 errors and upload abort.
- TypeScript: pass. Static source audit: 48 pass. Web/backend tests: 172 pass, 2 optional skips.
- Clean production Android Hermes export: `.qa-reliability-followup-20261008`; production API origin validator passes.
- Live diagnostics contained DNS resolution failures, cancelled requests, HTTP/2 REFUSED_STREAM and SETTINGS-preface errors plus a protected-photo rendering failure. This sample includes QA-generated traffic. No MOBILE_CRASH telemetry in the inspected 24-hour summary; that does NOT establish absence of native crashes.
- Pixel_7 Android 14 emulator: live login, check-in, offline checkout, automatic reconnect sync exercised with latest source.
- Session `a6eaa3f9-f0f2-4b16-a066-3abdf4633e06`: check-in 07:24:11 UTC; offline checkout 07:24:36 UTC; reconnect command completed 07:24:53.262 UTC; server update confirmed 07:24:54 UTC. Approximately 1–2 seconds to closure in this run versus ~53 seconds in earlier run. Not a latency guarantee.
- UI showed “Checkout complete. Your visit session is closed.” after reconnect. Screenshot: `followup-checkout-synced.png`.
- QA GPS simulated; only dedicated Live Map QA North used. Test attendance retained as evidence. QA account restored INACTIVE, no open QA sessions, emulator transports restored and test app stopped.

## Outstanding acceptance

Need affected physical Android phones for native crash/ANR capture, actual carrier transitions, long screen-off/OEM battery/reboot tests, permission-revocation delivery, profile/media persistence end-to-end, and background/locked-screen direct/group audio calls. Unit tests and emulator success do not certify those paths. No new native permissions or dependency upgrades introduced here. No web deployment performed in this follow-up.

## Final emulator QA and publication

- Repeated live login and Home / Visits / Chat / Discover / Profile navigation on Android Studio Pixel_7 Android 14 emulator with isolated `com.harrington.field.qa` debug installation.
- Cold restart retained login and refreshed completed working time (00:03:11) and location from the live server. No fatal AndroidRuntime exception observed in the inspected recent log window. Screenshot: `followup-final-coldstart.png`. Screen navigation does not establish media upload or two-device call acceptance.
- TypeScript, 21 behavioral tests and 48 source audit checks rerun successfully. Static source checks are not device acceptance tests.
- Clean final Android export `.qa-reliability-final-20261008` produced `AppEntry-f0ff97d8a4c3f91ea3b4fb07f8780384.hbc`; production API origin guard passed before publication.
- Published Android branch/channel `production`, runtime `1.4.0`.
- Update group: `de7a478d-cd96-4e32-89e8-4418fd8b15b6`.
- Android update: `01a11af7-6bd4-7e5a-859b-78d562086c15`.
- Dashboard: https://expo.dev/accounts/mohamedsajib/projects/harrington-field/updates/de7a478d-cd96-4e32-89e8-4418fd8b15b6
- Expo production manifest request for Android runtime 1.4.0 returned HTTP 200 and contained the exact newly published update ID. This confirms availability, not receipt by every field device.
- Compatible production-channel runtime 1.4.0 installs can receive this without reinstall. Signed-in work is not interrupted with forced reload; downloaded update activates on a subsequent cold launch. Older native runtimes are not covered by this publication.
- Cleanup: no open QA attendance sessions; QA North restored INACTIVE, emulator Wi-Fi/data enabled, isolated QA app and Metro stopped. Existing production app installation preserved.
