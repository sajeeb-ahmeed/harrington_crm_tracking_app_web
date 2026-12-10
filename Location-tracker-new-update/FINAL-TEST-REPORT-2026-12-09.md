# Harrington Field — Final refinement and test report (9 Dec 2026)

Source: `Source-Handoff-2026-10-08/` (Mobile v1.4.0 build 23 + Web v3.6.30). The original zips are still next to it, so every change can be compared against them.
Testing: Android Studio **Pixel_7 emulator (Android 14)**, a debug build of the app, and the **local web server** with the fixes, using a separate test database (`harrington_refine_qa`). Production data was not touched.

---

## 1. Bugs found and fixed (24 in total)

### A. Login / session (why people get logged out or can't log in)
| # | Bug | Fix | File |
|---|---|---|---|
| 1 | If the network dropped during a token refresh, the server treated the retry as a "stolen token" and **revoked every session** for that user, causing random logouts | Retrying with an unused replacement token is now recognized as a lost response and recovered; real theft is still detected | `web: lib/tokens.ts` |
| 2 | On some Samsung/Xiaomi phones the Keystore gets corrupted and SecureStore throws, so **login failed** | Delete the bad key and retry; an unreadable value is treated as absent | `mobile: src/auth/session.ts` |
| 3 | When a token expired the app stayed on screen and every request failed with 401 ("zombie" state) | Goes straight to the login screen with "Your session has ended" | `mobile: src/api/auth.ts` |
| 4 | Login/consent signed the user out if location/battery permission was denied | No more sign-out; Home shows a "Fix location access" button | `LoginScreen.tsx`, `ConsentScreen.tsx` |
| 5 | Battery optimization was mandatory, and Xiaomi/Oppo/Vivo hung for 90 seconds or crashed | Optional now: finishes within 3 seconds and never throws | `nativeReliability.ts`, `WorkSessionServiceModule.kt` |
| 6 | 6-second network timeout was too short for 2G | 15 seconds; check-in uses 20 seconds | `src/api/network.ts` |

### B. Check-in / checkout (why it works on some phones and not others)
| # | Bug | Fix |
|---|---|---|
| 7 | GPS accuracy > 100 m → server 500 "Could not update attendance" | Server records a reason automatically |
| 8 | Phone clock off by more than 2 minutes → check-in rejected every time | Server records server time |
| 9 | Offline checkout more than 2 minutes later → stuck forever, could never check in again | Server accepts it; app retries once on a 400 |
| 10 | GPS gave up after 10 seconds, failing indoors | 4-step fallback (cache → High → Balanced → 15-minute cache) |
| 11 | Permission reporting and CHECK_IN raced → first tap got 412 | Report permission first, retry once on 412 |
| 12 | Any GPS error showed up as a "permission" error | Shows the real message |
| 13 | **"Today's working time" was wrong when the phone clock was off** (found in live testing: showed 00:38 instead of 00:08) | Counter uses server time |
| 14 | Offline message said "tap Check in again" even when already checked in | Separate messages by context |

### C. Background tracking (why tracking stops on its own)
| # | Bug | Fix |
|---|---|---|
| 15 | **Reverse geocoding had no timeout; with slow internet the location task hung, and since Android runs location tasks one at a time, all tracking stopped** (found in live testing) | 4-second timeout |
| 16 | **The location task waited for the network upload**, so with slow internet new points were blocked for minutes (found in live testing) | Upload runs in the background |
| 17 | The location task waited behind the policy check; one hung native call blocked every point | Save the point first; the policy check runs alongside with a 45-second limit |
| 18 | After a background restart the running service was stopped and Android 12+ refused to start it again | Adopt the running service |
| 19 | One bad-clock point failed the whole batch and blocked the queue | Only that point is rejected |
| 20 | A speed > 200 / heading > 360 glitch failed the whole batch | Invalid values are not sent |
| 21 | Bad phone clock → points rejected | Clock offset corrected from the server `Date` header |
| 22 | A brief permission/GPS hiccup signed the user out | Pause, show banner, resume automatically when fixed |

### D. Other
| 23 | The zip had no `src/storage/`, so the app couldn't build | Copied from `Harrington_Field_Mobile` |
| 24 | Possible crash from `ActivityNotFoundException` in Kotlin | `tryStart()` |

---

## 2. Live test results (Pixel_7 emulator + local server)

| # | Test | Result |
|---|---|---|
| 1 | Wrong password | ✅ "Incorrect email or password." |
| 2 | Correct password | ✅ Login → consent screen |
| 3 | Consent, then **deny** location | ✅ Stays signed in; Home shows banner and Fix button |
| 4 | Fix button → allow "Allow all the time" | ✅ Banner clears on its own, GPS address appears |
| 5 | Check-in, with battery prompt **denied** | ✅ Check-in succeeds (old code blocked it) |
| 6 | GPS movement (6 steps) | ✅ 8 points saved on server |
| 7 | App in background | ✅ 6 background points, foreground service + notification running |
| 8 | Offline: move + checkout | ✅ "Checkout saved", GPS stops |
| 9 | Network back on | ✅ Checkout synced at the correct time, 5 offline points uploaded |
| 10 | Phone clock **30 minutes ahead**, check in | ✅ Check-in OK, "Active since" correct |
| 11 | Points with that clock | ✅ Saved at the correct time (max skew 2 s) |
| 12 | Timer with that clock | ✅ 00:00:28 (was 00:38 before the fix) |
| 13 | Opened again 2 days later / after emulator restart | ✅ Still signed in |
| 14 | Token revoked on server | ✅ Goes to login with "Your session has ended" |
| 15 | Signed in again | ✅ No second consent prompt, open session restored |
| 16 | **Permission revoked** mid-session | ✅ No sign-out, banner shown, recording paused |
| 17 | Permission allowed again | ✅ Recording resumes on its own |
| 18 | 8 movements after the hang fix | ✅ All 8 recorded, 25 points, task stuck count 0 |
| 19 | Sign out while checked in | ✅ Blocked with a clear message |
| 20 | Checkout → sign out | ✅ GPS stops, login screen |
| 21 | Sign in with no internet | ✅ "Unable to reach Harrington to sign in…" |

Automated checks: Mobile TypeScript ✅, tests 21/21 ✅, source audit 48/48 ✅ · Web TypeScript ✅, ESLint ✅, behavioral tests 89/91 (the 2 failures need an environment file for the database and are unrelated) ✅, refresh-token recovery tested live ✅.

---

## 3. What is still not verified (honest note)
- **Not tested on a real phone.** Emulator only; Xiaomi/Oppo/Samsung OEM battery killers, real carrier network switching, and 8-hour battery use are not covered.
- Chat, calls, and profile photo upload were not tested in depth this time (not related to check-in or login).
- iOS was not tested.

## 4. Release steps
1. **Deploy the web server first** (`lib/tokens.ts`, `lib/geo.ts`, `app/api/attendance`, `app/api/locations/batch`). Many fixes work immediately for existing apps too.
2. The mobile JS fixes can go out via OTA (`npm run update:production`, runtime 1.4.0).
3. Fixes #5 and #24 are in Kotlin, so a new build is needed: set `versionCode` to 24 in `app.config.js` and in `android/app/build.gradle`, then run `npm run build:android:production-apk`.
4. Before release, test once on 2–3 real phones (one Xiaomi or Oppo is a must).

## 5. Local test leftovers (delete if you want)
- `Harrington-Web-v3.6.30-Source/.env.local`: local DB settings + **generated test passwords** (gitignored). **Do not** include it in the deploy zip.
- MySQL database `harrington_refine_qa`: test data only.
- `D:\hfb`: short-path copy for the Android build (Windows 260-character path limit). Can be deleted.
- On the emulator, the earlier `com.harrington.field` QA build was uninstalled and replaced with the debug build.
