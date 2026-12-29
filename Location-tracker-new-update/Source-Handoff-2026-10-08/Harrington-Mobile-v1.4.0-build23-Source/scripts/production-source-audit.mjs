import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(path, "utf8");
/** The open conversation: its screen, its parts and its sending and voice code. */
const readChatRoom = async () => (await Promise.all([
  "src/screens/ChatRoomScreen.tsx", "src/chat/outbox.ts", "src/chat/useChatRoom.ts", "src/chat/useVoiceRecorder.ts", "src/chat/voicePlayer.ts",
  "src/chat/components/Composer.tsx", "src/chat/components/MediaViewer.tsx", "src/chat/components/MessageBubble.tsx", "src/chat/components/VoiceMessage.tsx",
  "src/chat/components/MessageMenu.tsx", "src/chat/components/ForwardSheet.tsx", "src/chat/components/Avatar.tsx", "src/chat/forward.ts",
].map(read))).join("\n");
const checks = [];
async function check(name, fn) {
  try { await fn(); checks.push({ name, result: "PASS" }); console.log(`PASS ${name}`); }
  catch (error) { const message = error instanceof Error ? error.message : String(error); checks.push({ name, result: "FAIL", error: message }); console.error(`FAIL ${name}: ${message}`); }
}

await check("consent storage and submissions require policy version 2", async () => {
  const [session, consent, service] = await Promise.all([read("src/auth/session.ts"), read("src/screens/ConsentScreen.tsx"), read("src/tracking/service.ts")]);
  assert.match(session, /LOCATION_CONSENT_VERSION = 2/);
  assert.match(session, /hf_location_consent_v2/);
  assert.match(consent, /LOCATION_CONSENT_VERSION/);
  assert.match(service, /policyVersion:\s*LOCATION_CONSENT_VERSION/);
});

await check("consent screen exposes the promised sign-out action", async () => {
  const source = await read("src/screens/ConsentScreen.tsx");
  assert.match(source, /Sign out without accepting/);
  assert.match(source, /resetAuth\(\);[\s\S]*logout\(\)\.catch/);
});

await check("refresh preserves credentials on retryable server failures", async () => {
  const source = await read("src/api/auth.ts");
  assert.match(source, /response\.status === 401 \|\| response\.status === 403/);
  assert.doesNotMatch(source, /if \(!response\.ok\) \{\s*await Session\.clear\(\)/s);
});

await check("native authentication never participates in the browser cookie jar", async () => {
  const [auth, client] = await Promise.all([read("src/api/auth.ts"), read("src/api/client.ts")]);
  assert.match(auth, /api\/local-login[\s\S]*credentials:\s*"omit"/);
  assert.match(auth, /api\/auth\/refresh[\s\S]*credentials:\s*"omit"/);
  assert.match(client, /credentials:\s*"omit"/);
  assert.match(auth, /X-Client-Platform/);
  assert.match(auth, /clientPlatform:\s*"native"/);
  assert.match(auth, /requireTokenResponse/);
  assert.match(auth, /typeof data\.refreshToken !== "string"/);
  assert.match(auth, /server did not return a valid mobile session/i);
});

await check("SecureStore receives only validated string authentication values", async () => {
  const session = await read("src/auth/session.ts");
  assert.match(session, /typeof refresh !== "string"/);
  assert.match(session, /refresh\.length === 0/);
  assert.match(session, /await writeSecure\(REFRESH_KEY, refresh\);[\s\S]*accessToken = access/);
});

await check("logout revokes online and securely retries server revocation after offline sign-out", async () => {
  const [auth, session] = await Promise.all([read("src/api/auth.ts"), read("src/auth/session.ts")]);
  assert.match(auth, /method:\s*"DELETE"/);
  assert.match(auth, /setPendingRevocation\(refreshToken\)/);
  assert.match(auth, /revokePendingRefreshToken/);
  assert.match(auth, /await revokePendingRefreshToken\(\)/);
  assert.match(auth, /setPendingRevocation\(refreshToken\)[\s\S]*await Session\.clear\(\)[\s\S]*revokeRefreshToken/);
  assert.match(auth, /revokePushDevice\(accessToken\)/);
  assert.match(auth, /api\/mobile\/push/);
  assert.match(session, /hf_pending_refresh_revoke/);
});

await check("location uploader deletes only acknowledged or terminal events", async () => {
  const source = await read("src/tracking/uploader.ts");
  assert.match(source, /acceptedIds/);
  assert.match(source, /skippedPoints/);
  assert.match(source, /rejectedPoints/);
  assert.match(source, /retryable === false/);
  assert.doesNotMatch(source, /Queue\.deleteIds\(rows\.map/);
});

await check("uploader locking and backoff are tracking-session scoped", async () => {
  const source = await read("src/tracking/uploader.ts");
  assert.match(source, /new Map<string, ReturnType<typeof singleFlight<FlushResult>>>/);
  // Android freezes timers in the background; an upload must never wait for one.
  const network = await read("src/api/network.ts");
  assert.match(network, /if \(attempt > 0 && !canPause\(\)\) break;/);
  assert.match(source, /new Map<string, \{ delayMs: number; nextAttemptAt: number \}>/);
});

await check("expired historical queues have an explicit terminal cleanup path", async () => {
  const [uploader, queue] = await Promise.all([read("src/tracking/uploader.ts"), read("src/tracking/queue.ts")]);
  assert.match(uploader, /response\.status === 410/);
  assert.match(uploader, /deleteTrackingSession/);
  assert.match(queue, /deleteTrackingSession/);
});

await check("overnight work windows apply the previous weekday after midnight", async () => {
  const source = await read("src/tracking/policy.ts");
  assert.match(source, /local\.day \+ 6\) % 7/);
});

await check("all checked-in tracking reconciliations require current consent", async () => {
  const source = await read("src/tracking/service.ts");
  assert.match(source, /current work-location consent must be accepted again/i);
});

await check("attendance recovery is employee-scoped and continues remote-device sessions safely", async () => {
  const [database, queue, attendanceSync, service, home] = await Promise.all([
    read("src/storage/database.ts"),
    read("src/tracking/queue.ts"),
    read("src/tracking/attendanceSync.ts"),
    read("src/tracking/service.ts"),
    read("src/screens/HomeScreen.tsx"),
  ]);
  assert.match(database, /pending_attendance_actions[\s\S]*employee_id TEXT/);
  assert.match(queue, /getPendingCheckout\(employeeId: string\)/);
  assert.match(queue, /WHERE employee_id = \? OR employee_id IS NULL/);
  assert.match(attendanceSync, /no open attendance session\|already been closed/i);
  assert.match(service, /attendanceRecoveryRequired: belongsToAnotherDevice/);
  assert.match(service, /attendanceCheckedIn: attendance\.today\.checkedIn && !belongsToAnotherDevice/);
  assert.match(home, /Check in here/);
  assert.match(home, /checkInResult\.resumed/);
});

await check("release signing never defaults to the Android debug key", async () => {
  const gradle = await read("android/app/build.gradle");
  const buildTypes = gradle.slice(gradle.indexOf("buildTypes {"), gradle.indexOf("packagingOptions"));
  const release = buildTypes.slice(buildTypes.indexOf("release {"));
  assert.doesNotMatch(release, /signingConfig\s+signingConfigs\.debug/);
  assert.match(release, /Release signing is supplied by EAS\/Gradle injected credentials/);
});

await check("runtime API configuration fails closed without an explicit base URL", async () => {
  const env = await read("src/config/env.ts");
  assert.doesNotMatch(env, /http:\/\//);
  assert.match(env, /EXPO_PUBLIC_BASE_URL/);
  assert.match(env, /\?\?\s*\n\s*""/);
});

await check("preview and production endpoints use HTTPS", async () => {
  const source = await read("eas.json");
  assert.doesNotMatch(source, /http:\/\//);
  assert.doesNotMatch(source, /crm\.harrington\.com\.co/);
  assert.match(source, /https:\/\/marketing\.harrington\.international/);
});

await check("OTA updates are checked, downloaded and applied without employee action", async () => {
  const [app, updater] = await Promise.all([
    read("App.tsx"),
    read("src/updates/automaticUpdates.ts"),
  ]);
  // Every open checks visibly (spinner, then 0-100%), with time limits so
  // nobody waits on a slow network, and never restarts during a call.
  assert.match(app, /runVisibleUpdate\(\)/);
  assert.match(app, /<UpdateOverlay \/>/);
  assert.match(app, /AppState\.addEventListener/);
  assert.match(updater, /VISIBLE_CHECK_TIMEOUT_MS = 4_000/);
  assert.match(updater, /restartIsSafe\(runId\)/);
  // The update screen can never stay up: every phase has a limit, and
  // "Continue" always opens the app.
  assert.match(updater, /VISIBLE_PHASE_LIMIT_MS/);
  assert.match(updater, /export function dismissVisibleUpdate/);
  assert.match(updater, /Updates\.checkForUpdateAsync\(\)/);
  assert.match(updater, /Updates\.fetchUpdateAsync\(\)/);
  assert.match(updater, /Updates\.reloadAsync\(\)/);
  assert.match(updater, /RETRY_DELAYS_MS/);
});

await check("Profile shows the installed version and can update or install from there", async () => {
  const [profile, card] = await Promise.all([
    read("src/screens/ProfileScreen.tsx"),
    read("src/screens/AppVersionScreen.tsx"),
  ]);
  assert.match(profile, /navigate\("AppVersion"\)/);
  assert.match(card, /ENV\.APP_VERSION/);
  assert.match(card, /runVisibleUpdate\(\)/);
  assert.match(card, /<AppUpdateCard \/>/);
});

await check("a silent server wake restarts stopped tracking and sends queued positions", async () => {
  const [task, service] = await Promise.all([
    read("src/calls/backgroundIncomingCall.ts"),
    read("src/tracking/service.ts"),
  ]);
  assert.match(task, /payload\.type === "TRACKING_WAKE"/);
  assert.match(service, /export function wakeTrackingFromPush/);
  // A wake runs in the background, where a stopped location request cannot be started again.
  const wake = service.slice(service.indexOf("export function wakeTrackingFromPush"));
  const wakeBody = wake.slice(0, wake.indexOf("\n}"));
  assert.match(wakeBody, /await startLocationUpdates\(\)/);
  assert.doesNotMatch(wakeBody, /stopLocationUpdates|stopNativeTracking|stopLocationUpdatesAsync/);
  assert.match(service, /flush\(runtime\.trackingSessionId, \{ force: true \}\)/);
});

await check("a checked-in employee still sees the session when the app opens without internet", async () => {
  const [app, service] = await Promise.all([read("App.tsx"), read("src/tracking/service.ts")]);
  assert.match(app, /authenticatedNow \? restoredWorkSession\(account\.id\) : \{\}/);
  assert.equal(service.match(/rememberWorkSession\(\);/g)?.length, 2);
});

await check("temporary Android DNS resolution failures recover without repeated user action", async () => {
  const [network, auth, client] = await Promise.all([
    read("src/api/network.ts"),
    read("src/api/auth.ts"),
    read("src/api/client.ts"),
  ]);
  assert.match(network, /unknownhost\|unable to resolve host\|no address associated with hostname/i);
  assert.match(network, /DNS_RETRY_DELAYS_MS/);
  assert.match(network, /connectexception/i);
  assert.match(network, /AbortController/);
  assert.match(network, /DEFAULT_TIMEOUT_MS = 15_000/);
  assert.match(network, /TRANSIENT_HTTP_STATUSES/);
  assert.match(network, /response\.status/);
  assert.match(auth, /fetchWithDnsRecovery/);
  assert.match(client, /fetchWithDnsRecovery/);
});

await check("check-in validates empty responses and recovers authoritative committed sessions", async () => {
  const [home, client, policy] = await Promise.all([
    read("src/screens/HomeScreen.tsx"),
    read("src/api/client.ts"),
    read("src/tracking/policy.ts"),
  ]);
  assert.match(client, /if \(!parsed \|\| data === null\)/);
  assert.match(client, /!parsed \|\| data === null/);
  assert.match(client, /networkOptions\.retryTransient/);
  assert.match(home, /validCheckInResponse/);
  assert.match(home, /getAttendanceState\(\)\.catch/);
  assert.match(home, /attendance\.today\.deviceId !== deviceId/);
  assert.match(home, /activateTrackingAfterCheckIn/);
  assert.match(home, /then\(\(\) => reconcileTracking\(\)\)/);
  assert.match(policy, /validConfig/);
  assert.match(policy, /cachedConfig/);
});

await check("native login and home notices recover cleanly from incomplete proxy responses", async () => {
  const [auth, home] = await Promise.all([
    read("src/api/auth.ts"),
    read("src/screens/HomeScreen.tsx"),
  ]);
  assert.match(auth, /retryTransient:\s*true/);
  assert.match(auth, /retryDelaysMs:\s*\[0, 1_000, 2_500\]/);
  assert.match(home, /message && message !== displayTrackingError/);
});

await check("mobile-data and Wi-Fi transitions retry attendance safely", async () => {
  const [network, client, home, attendanceSync, syncService] = await Promise.all([
    read("src/api/network.ts"),
    read("src/api/client.ts"),
    read("src/screens/HomeScreen.tsx"),
    read("src/tracking/attendanceSync.ts"),
    read("src/sync/service.ts"),
  ]);
  assert.match(network, /connectexception/);
  assert.match(network, /retryDelaysMs/);
  assert.match(client, /networkOptions\.retryTransient/);
  assert.match(home, /idempotencyKey/);
  assert.match(home, /retryDelaysMs:\s*\[0, 1_000, 2_500, 5_000\]/);
  assert.match(attendanceSync, /retryDelaysMs:\s*\[0, 1_000, 2_500, 5_000\]/);
  assert.match(syncService, /NetInfo\.addEventListener/);
  assert.match(syncService, /network\.isConnected/);
});


await check("a dead connection never traps sign-in or check-in on mobile data", async () => {
  const client = await read("plugins/android/ResilientHttpClient.kt");
  const application = await read("android/app/src/main/java/com/harrington/field/MainApplication.kt");
  assert.match(client, /protocols\(listOf\(Protocol\.HTTP_1_1\)\)/);
  assert.match(client, /registerDefaultNetworkCallback/);
  assert.match(application, /super\.onCreate\(\)\r?\n\s+ResilientHttpClient\.install\(this\)/);
  assert.equal(await read("android/app/src/main/java/com/harrington/field/ResilientHttpClient.kt"), client);
});

await check("any network: Wi-Fi without internet falls back to mobile data, and our server is found when DNS fails", async () => {
  const [client, config] = await Promise.all([read("plugins/android/ResilientHttpClient.kt"), read("app.config.js")]);
  assert.match(client, /\.socketFactory\(routedSockets\)/);
  assert.match(client, /\.dns\(routedDns\)/);
  assert.match(client, /TRANSPORT_CELLULAR/);
  assert.match(client, /FAILURES_BEFORE_MOBILE_DATA = 3/);
  assert.match(client, /MOBILE_DATA_HOLD_MS = 10 \* 60_000L/);
  // Only our own domain uses the backup lookup.
  assert.match(client, /OWN_DOMAIN = "harrington\.international"/);
  assert.match(config, /"CHANGE_NETWORK_STATE"/);
});

await check("in-app updates are same-key only and never interrupt a checked-in employee", async () => {
  const [updater, installed, manifest, plugin, config, pkg] = await Promise.all([
    read("plugins/android/AppUpdate.kt"),
    read("android/app/src/main/java/com/harrington/field/AppUpdate.kt"),
    read("android/app/src/main/AndroidManifest.xml"),
    read("plugins/withProductionAndroidHardening.js"),
    read("app.config.js"),
    read("android/app/src/main/java/com/harrington/field/WorkSessionServicePackage.kt"),
  ]);
  assert.equal(installed, updater);
  assert.match(updater, /if \(!required && isCheckedIn\(context\)\) return "CHECKED_IN"/);
  assert.match(updater, /url\.startsWith\("https:\/\/"\)/);
  assert.match(updater, /candidate\.packageName == context\.packageName/);
  for (const source of [manifest, config]) {
    assert.match(source, /REQUEST_INSTALL_PACKAGES/);
    assert.match(source, /UPDATE_PACKAGES_WITHOUT_USER_ACTION/);
  }
  for (const source of [manifest, plugin]) {
    assert.match(source, /\.AppUpdateReceiver/);
    assert.match(source, /\.AppUpdateJobService/);
  }
  for (const source of [pkg, plugin]) assert.match(source, /AppUpdateModule\(reactContext\)/);
});

await check("switching the phone's Location off never stops a work session for good", async () => {
  const [service, alert, installed, application, plugin] = await Promise.all([
    read("src/tracking/service.ts"),
    read("plugins/android/LocationOffAlert.kt"),
    read("android/app/src/main/java/com/harrington/field/LocationOffAlert.kt"),
    read("android/app/src/main/java/com/harrington/field/MainApplication.kt"),
    read("plugins/withProductionAndroidHardening.js"),
  ]);
  assert.match(service, /if \(!permissions\.foreground\) \{\s+stopFlushTimer\(\);[\s\S]{0,420}await stopLocationUpdates\(\);\s+\}/);
  assert.equal(installed, alert);
  for (const source of [application, plugin]) assert.match(source, /LocationOffAlert\.install\(this\)/);
});

await check("release builds keep the class that starts the app in the background", async () => {
  const [plugin, rules] = await Promise.all([read("plugins/withProductionAndroidHardening.js"), read("android/app/proguard-rules.pro")]);
  for (const source of [plugin, rules]) assert.match(source, /-keep class \* implements expo\.modules\.apploader\.HeadlessAppLoader \{ \*; \}/);
});

await check("a background start keeps positions flowing when the app is opened", async () => {
  const [loader, built, plugin, manifest] = await Promise.all([
    read("plugins/android/WorkSessionAppLoader.kt"),
    read("android/app/src/main/java/com/harrington/field/WorkSessionAppLoader.kt"),
    read("plugins/withProductionAndroidHardening.js"),
    read("android/app/src/main/AndroidManifest.xml"),
  ]);
  assert.equal(built, loader);
  // Expo's loader closed or forgot the running app: positions then queued forever (1.5.6).
  assert.match(loader, /override fun isRunning\(appScopeKey: String\?\): Boolean = false/);
  assert.match(loader, /override fun invalidateApp\(appScopeKey: String\?\): Boolean = false/);
  assert.doesNotMatch(loader, /callback\?\.apply\(false\)/);
  assert.match(plugin, /"WorkSessionAppLoader\.kt"/);
  assert.match(plugin, /"android:value": "com\.harrington\.field\.WorkSessionAppLoader", "tools:replace": "android:value"/);
  assert.match(manifest, /AppLoader#react-native-headless" android:value="com\.harrington\.field\.WorkSessionAppLoader" tools:replace="android:value"/);
});

await check("a checked-in phone keeps reporting and reminding while Location is off", async () => {
  const [service, health, alert, plugin, app, home] = await Promise.all([
    read("src/tracking/service.ts"), read("src/tracking/health.ts"), read("plugins/android/LocationOffAlert.kt"),
    read("plugins/withProductionAndroidHardening.js"), read("App.tsx"), read("src/screens/HomeScreen.tsx"),
  ]);
  assert.match(service, /registerHeadlessTask\("HarringtonWorkSessionPulse"/);
  assert.match(alert, /HeadlessJsTaskConfig\("HarringtonWorkSessionPulse"/);
  // Company rule: five reminders, five minutes apart, then the server checks out.
  assert.match(alert, /REMIND_EVERY_MS = 5 \* 60_000L/);
  assert.match(alert, /MAX_REMINDERS = 5/);
  assert.match(health, /locationOffExpired: alerts\?\.locationOffExpired/);
  assert.match(health, /locationServicesEnabled: permissions\?\.servicesEnabled/);
  assert.match(health, /notificationsEnabled: alerts\?\.notificationsEnabled/);
  assert.match(plugin, /WorkSessionPulseReceiver/);
  assert.match(plugin, /WorkSessionPulseService/);
  assert.match(app, /<LocationOffGate>/);
  assert.match(home, /<NotificationAccessCard \/>/);
});

await check("v1.5.8 identifies itself consistently and sends release metadata", async () => {
  const [env, config, client, auth, consent] = await Promise.all([
    read("src/config/env.ts"), read("app.config.js"), read("src/api/client.ts"), read("src/api/auth.ts"), read("src/screens/ConsentScreen.tsx"),
  ]);
  assert.match(env, /APP_VERSION:\s*Application\.nativeApplicationVersion \|\| "1\.5\.8"/);
  assert.match(env, /BUILD_NUMBER:\s*Number\.parseInt\(Application\.nativeBuildVersion \?\? "", 10\) \|\| 32/);
  assert.match(config, /version:\s*"1\.5\.8"/);
  assert.match(config, /versionCode:\s*32/);
  assert.match(config, /buildNumber:\s*"25"/);
  assert.match(client, /X-Harrington-App-Version/);
  assert.match(client, /X-Harrington-Build-Number/);
  assert.match(auth, /X-Harrington-App-Version/);
  assert.match(consent, /buildNumber:\s*ENV\.BUILD_NUMBER/);
});

await check("production Android manifest blocks unnecessary overlay storage and cleartext access while retaining call vibration", async () => {
  const [manifest, config, gradleProps, hardening] = await Promise.all([
    read("android/app/src/main/AndroidManifest.xml"), read("app.config.js"), read("android/gradle.properties"), read("plugins/withProductionAndroidHardening.js"),
  ]);
  assert.match(manifest, /android\.permission\.SYSTEM_ALERT_WINDOW" tools:node="remove"/);
  assert.match(manifest, /android\.permission\.READ_EXTERNAL_STORAGE" tools:node="remove"/);
  assert.match(manifest, /android\.permission\.WRITE_EXTERNAL_STORAGE" tools:node="remove"/);
  assert.match(manifest, /android\.permission\.VIBRATE/);
  assert.doesNotMatch(manifest, /android\.permission\.VIBRATE" tools:node="remove"/);
  assert.match(manifest, /android\.permission\.CAMERA" tools:node="remove"/);
  assert.match(manifest, /usesCleartextTraffic="false"/);
  assert.match(config, /blockedPermissions/);
  assert.match(config, /android\.permission\.SYSTEM_ALERT_WINDOW/);
  assert.match(config, /android\.permission\.CAMERA/);
  assert.match(hardening, /"tools:node": "remove"/);
  assert.match(gradleProps, /EX_DEV_CLIENT_NETWORK_INSPECTOR=false/);
});

await check("production packages use ABI targeting, R8, resource shrinking, and compact assets", async () => {
  const [eas, hardening, discover, nav] = await Promise.all([
    read("eas.json"),
    read("plugins/withProductionAndroidHardening.js"),
    read("src/screens/DiscoverScreen.tsx"),
    read("src/components/FieldBottomNav.tsx"),
  ]);
  // The direct-download APK must install on 32-bit and 64-bit phones.
  assert.match(eas, /"production-apk"[\s\S]*?"HARRINGTON_ANDROID_ABIS":\s*"armeabi-v7a,arm64-v8a"/);
  assert.match(hardening, /android\.enableMinifyInReleaseBuilds["']?:\s*["']true/);
  assert.match(hardening, /android\.enableShrinkResourcesInReleaseBuilds["']?:\s*["']true/);
  assert.match(hardening, /expo\.useLegacyPackaging["']?:\s*["']true/);
  assert.match(discover, /prestige-faucet-discover\.webp/);
  assert.match(nav, /@expo\/vector-icons\/Feather/);
});

await check("Android background jobs have the boot persistence permission required by TaskManager", async () => {
  const [manifest, config] = await Promise.all([
    read("android/app/src/main/AndroidManifest.xml"),
    read("app.config.js"),
  ]);
  assert.match(manifest, /android\.permission\.RECEIVE_BOOT_COMPLETED/);
  assert.match(config, /"RECEIVE_BOOT_COMPLETED"/);
});

await check("checked-in Android recovery is boot-aware and battery-optimization controlled", async () => {
  const [manifest, config, receiver, module, reliability, service, patcher, login] = await Promise.all([
    read("android/app/src/main/AndroidManifest.xml"),
    read("app.config.js"),
    read("android/app/src/main/java/com/harrington/field/WorkSessionRecoveryReceiver.kt"),
    read("android/app/src/main/java/com/harrington/field/WorkSessionServiceModule.kt"),
    read("src/tracking/nativeReliability.ts"),
    read("src/tracking/service.ts"),
    read("scripts/patch-expo-location-android.mjs"),
    read("src/screens/LoginScreen.tsx"),
  ]);
  assert.match(manifest, /android\.permission\.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/);
  assert.match(config, /REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/);
  assert.match(manifest, /WorkSessionRecoveryReceiver/);
  assert.match(receiver, /ACTION_BOOT_COMPLETED/);
  assert.match(receiver, /ACTION_MY_PACKAGE_REPLACED/);
  assert.match(receiver, /KEY_RECOVERY_PENDING/);
  assert.match(module, /isIgnoringBatteryOptimizations/);
  assert.match(module, /getHistoricalProcessExitReasons/);
  assert.match(module, /ApplicationExitInfo\.REASON_USER_REQUESTED/);
  assert.match(reliability, /requestBatteryOptimizationExemption/);
  assert.match(service, /setNativeWorkSessionState\(true, session\.id\)/);
  assert.match(service, /recordStoppedProcessIncident/);
  assert.match(service, /APP_PROCESS_STOPPED_DURING_WORK_SESSION/);
  assert.match(patcher, /HARRINGTON_FGS_BOOT_RECOVERY_V2/);
  assert.match(patcher, /ACCESS_BACKGROUND_LOCATION/);
  assert.match(login, /requestTrackingPermissions/);
  assert.match(login, /requestBatteryReliability/);
});

await check("standard Android consent and runtime permission flow is explicit", async () => {
  const [gitignore, nativeModule, permissions, consent, notifications, calls, chat, app, env, config, packageJson] = await Promise.all([
    read(".gitignore"),
    read("modules/device-audio/android/src/main/java/expo/modules/harringtonaudio/DeviceAudioModule.kt"),
    read("src/tracking/permissions.ts"),
    read("src/screens/ConsentScreen.tsx"),
    read("src/notifications/service.ts"),
    read("src/calls/CallProvider.tsx"),
    readChatRoom(),
    read("App.tsx"),
    read("src/config/env.ts"),
    read("app.config.js"),
    read("package.json"),
  ]);
  assert.match(gitignore, /^\/android\/$/m);
  assert.doesNotMatch(gitignore, /^android\/$/m);
  assert.match(nativeModule, /Name\("HarringtonDeviceAudio"\)/);
  assert.doesNotMatch(nativeModule, /RestrictionsManager|DevicePolicyManager|applicationRestrictions/);
  assert.match(permissions, /requestForegroundPermissionsAsync\(\)[\s\S]*requestBackgroundPermissionsAsync\(\)/);
  assert.doesNotMatch(permissions, /verifyEnterpriseDevice/);
  assert.match(consent, /Agree and continue/);
  assert.match(consent, /Read the full location policy/);
  assert.match(consent, /disclosureItems\.map/);
  assert.match(consent, /\{CONSENT_COPY\}/);
  assert.match(consent, /requestTrackingPermissions\(\)/);
  assert.doesNotMatch(consent, /requestRecordingPermissionsAsync|configureNativeCalling/);
  assert.match(consent, /requestNotificationPermission\(\)/);
  assert.match(consent, /needed for checking in and recording a work session/i);
  assert.match(consent, /MANDATORY_LOCATION_ACCESS_DENIED/);
  assert.doesNotMatch(consent, /resetAuth\(`Work-session access requires attention/);
  assert.match(notifications, /Notifications\.requestPermissionsAsync\(\)/);
  assert.match(calls, /requestRecordingPermissionsAsync\(\)/);
  assert.match(chat, /requestRecordingPermissionsAsync\(\)/);
  assert.doesNotMatch(app, /configureNativeCalling\(\)/);
  assert.match(calls, /getRecordingPermissionsAsync\(\)[\s\S]*A previous work call is available/);
  for (const source of [app, env, config, packageJson]) assert.doesNotMatch(source, /ENTERPRISE_REQUIRED|enterprise-device-state|Device Owner|Fully Managed/);
  assert.match(config, /"FOREGROUND_SERVICE_LOCATION"/);
  assert.match(config, /"RECORD_AUDIO"/);
  assert.match(packageJson, /"nativeModulesDir": "\.\/modules"/);
});

await check("audio calls verify the production realtime service before opening media", async () => {
  const [calls, realtime] = await Promise.all([
    read("src/calls/CallProvider.tsx"),
    read("src/chat/realtime.ts"),
  ]);
  assert.match(realtime, /waitForChatSocketConnection/);
  assert.match(realtime, /connect_error/);
  assert.match(calls, /api\/realtime-health/);
  assert.match(calls, /const socket = await ensureRealtimeReady\(\);[\s\S]*await prepareMedia\(\)/);
  assert.match(calls, /await prepareMedia\(\);[\s\S]*getRecordingPermissionsAsync\(\)[\s\S]*getAudioTracks\(\)[\s\S]*call:start/);
  assert.match(calls, /No call was placed/);
  assert.match(calls, /live calling service did not respond/i);
});

await check("phase 4 calls support lock-screen delivery and network recovery", async () => {
  const [config, manifest, app, nativeCalling, backgroundCall, calls, consent, packageJson] = await Promise.all([
    read("app.config.js"),
    read("android/app/src/main/AndroidManifest.xml"),
    read("App.tsx"),
    read("src/calls/nativeCalling.ts"),
    read("src/calls/backgroundIncomingCall.ts"),
    read("src/calls/CallProvider.tsx"),
    read("src/screens/ConsentScreen.tsx"),
    read("package.json"),
  ]);
  assert.match(packageJson, /"react-native-callkeep"/);
  assert.match(packageJson, /"@react-native-community\/netinfo"/);
  assert.match(config, /"USE_FULL_SCREEN_INTENT"/);
  assert.match(config, /@config-plugins\/react-native-callkeep/);
  assert.match(manifest, /VoiceConnectionService/);
  assert.match(manifest, /android:showWhenLocked="true"/);
  assert.match(manifest, /android:turnScreenOn="true"/);
  assert.match(app, /registerIncomingCallBackgroundTask/);
  assert.match(nativeCalling, /displayIncomingCall/);
  // The other mode needs two permissions this app does not have; Android then
  // ignores every call and covers the call screen with a permission question.
  assert.match(nativeCalling, /selfManaged:\s*true/);
  assert.match(calls, /openFromAlert/);
  assert.match(backgroundCall, /Notifications\.registerTaskAsync/);
  assert.match(await read("src/calls/incomingAlert.ts"), /raw\.type !== "CHAT_CALL_INCOMING"/);
  assert.match(backgroundCall, /readIncomingCall\(payload\)/);
  assert.match(backgroundCall, /CHAT_CALL_ENDED/);
  const callkeepPatch = await read("scripts/patch-react-native-callkeep-android.mjs");
  assert.match(callkeepPatch, /HARRINGTON_NEW_ARCH_CALLKEEP_V1/);
  assert.match(callkeepPatch, /TurboModule parser rejects two @ReactMethod exports/);
  // Closing the app after a call must never end location tracking.
  assert.match(callkeepPatch, /"HARRINGTON_KEEP_TRACKING_V1", endsTheApp/);
  assert.match(nativeCalling, /sessionsAllowed[\s\S]*!closingIsSafe\) return false/);
  assert.match(calls, /NetInfo\.addEventListener/);
  assert.match(calls, /iceRestart:\s*true/);
  assert.match(calls, /call:diagnostic/);
  assert.match(calls, /getRecordingPermissionsAsync\(\)[\s\S]*A previous work call is available/);
  assert.match(consent, /Android phone-account integration/);
});

await check("mandatory location enforcement records incidents and signs out without changing checked-in sampling", async () => {
  const [service, session, queue, nativeService, application, hardening] = await Promise.all([
    read("src/tracking/service.ts"),
    read("src/auth/session.ts"),
    read("src/tracking/queue.ts"),
    read("android/app/src/main/java/com/harrington/field/WorkSessionServiceModule.kt"),
    read("android/app/src/main/java/com/harrington/field/MainApplication.kt"),
    read("plugins/withProductionAndroidHardening.js"),
  ]);
  assert.match(service, /pauseForMandatoryLocationAccess/);
  assert.doesNotMatch(service, /await logout\(\)/);
  assert.match(service, /setPendingPermissionIncident/);
  assert.match(service, /incidentDetectedAt: incident\?\.recordedAt/);
  assert.match(service, /distanceInterval: 0/);
  assert.match(service, /pausesUpdatesAutomatically: false/);
  assert.match(service, /killServiceOnDestroy: false/);
  assert.match(session, /hf_location_permission_decision_v1/);
  assert.match(session, /hf_pending_location_permission_incident_v1/);
  assert.match(session, /hf_auth_notice_v1/);
  assert.match(service, /HarringtonWorkSessionService/);
  assert.match(nativeService, /stopService\(intent\)/);
  assert.match(application, /add\(WorkSessionServicePackage\(\)\)/);
  assert.match(hardening, /WorkSessionServiceModule\.kt/);
  assert.match(queue, /INSERT INTO pending_points/);
});

await check("native build numbers are deterministic and match the API release metadata", async () => {
  const [eas, env, config, androidGradle] = await Promise.all([
    read("eas.json"),
    read("src/config/env.ts"),
    read("app.config.js"),
    read("android/app/build.gradle"),
  ]);
  assert.match(eas, /"appVersionSource": "local"/);
  assert.doesNotMatch(eas, /"autoIncrement": true/);
  assert.match(env, /BUILD_NUMBER:\s*Number\.parseInt\(Application\.nativeBuildVersion \?\? "", 10\) \|\| 32/);
  assert.match(config, /versionCode:\s*32/);
  assert.match(config, /buildNumber:\s*"25"/);
  assert.match(config, /bundleIdentifier:\s*"com\.harrington\.field"/);
  assert.match(androidGradle, /versionCode 32/);
  assert.match(androidGradle, /versionName "1\.5\.8"/);
});

await check("Expo SDK 57 dependencies use the tested compatibility matrix", async () => {
  const packageJson = JSON.parse(await read("package.json"));
  const expected = {
    expo: "~57.0.25",
    "expo-file-system": "~57.0.7",
    "expo-video": "~57.0.5",
    "expo-image-manipulator": "~57.0.20",
    "expo-location": "~57.0.20",
    "expo-secure-store": "~57.0.4",
    "expo-sqlite": "~57.0.3",
    "expo-system-ui": "~57.0.4",
    "expo-task-manager": "~57.0.20",
    "expo-updates": "~57.0.23",
    "expo-audio": "~57.0.5",
    "expo-device": "~57.0.2",
    "expo-notifications": "~57.0.21",
    "@expo-google-fonts/manrope": "0.4.2",
    "react-native": "0.86.3",
  };
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((name) => [name, packageJson.dependencies[name]])), expected);
  assert.equal(packageJson.dependencies["expo-dev-client"], undefined);
  assert.ok(packageJson.expo.autolinking.exclude.includes("expo-dev-client"));
  const patcher = await read("scripts/patch-expo-location-android.mjs");
  assert.match(patcher, /"57\.0\.14"/);
});

await check("Expo OTA updates are production-channel and runtime compatible", async () => {
  const [config, eas] = await Promise.all([read("app.config.js"), read("eas.json")]);
  assert.match(config, /policy:\s*"appVersion"/);
  assert.match(config, /https:\/\/u\.expo\.dev\/\$\{projectId\}/);
  assert.match(config, /checkAutomatically:\s*"ON_LOAD"/);
  assert.match(config, /"expo-channel-name":\s*updateChannel/);
  assert.match(eas, /"production-apk":\s*\{[\s\S]*?"channel":\s*"production"/);
  assert.match(eas, /"production":\s*\{[\s\S]*?"channel":\s*"production"/);
});

await check("Native sign-in isolates shared-network failures without exposing the email", async () => {
  const [auth, retry] = await Promise.all([read("src/api/auth.ts"), read("src/api/loginRetry.ts")]);
  assert.match(auth, /Crypto\.digestStringAsync/);
  assert.match(auth, /Crypto\.CryptoDigestAlgorithm\.SHA256/);
  assert.match(auth, /"X-Harrington-Login-Key": identityKey/);
  assert.match(auth, /email: normalizedEmail/);
  assert.match(auth, /loginErrorWithRetry\(response/);
  assert.match(retry, /retry-after/);
  assert.match(retry, /Try again in \$\{wait\}/);
});

await check("Professional Manrope typography is bundled and applied across mobile surfaces", async () => {
  const [app, typography, login, home, visits, chat, chatRoom, discover, profile, consent, bottomNav, ui, appearance] = await Promise.all([
    read("App.tsx"),
    read("src/theme/typography.ts"),
    read("src/screens/LoginScreen.tsx"),
    read("src/screens/HomeScreen.tsx"),
    read("src/screens/VisitsScreen.tsx"),
    read("src/screens/ChatScreen.tsx"),
    readChatRoom(),
    read("src/screens/DiscoverScreen.tsx"),
    read("src/screens/ProfileScreen.tsx"),
    read("src/screens/ConsentScreen.tsx"),
    read("src/components/FieldBottomNav.tsx"),
    read("src/components/ui.tsx"),
    read("src/screens/AppearanceScreen.tsx"),
  ]);
  assert.match(app, /useFonts\(fontAssets\)/);
  assert.doesNotMatch(typography, /CormorantGaramond/);
  assert.match(typography, /Manrope_800ExtraBold/);
  for (const source of [login, home, visits, chat, chatRoom, discover, profile, consent, bottomNav, ui, appearance]) {
    assert.match(source, /fonts\./);
    assert.doesNotMatch(source, /fontFamily:\s*"serif"/);
  }
});

await check("SafeAreaView comes from the maintained safe-area package", async () => {
  const source = await read("src/components/ui.tsx");
  assert.match(source, /import \{ SafeAreaView \} from "react-native-safe-area-context"/);
  assert.doesNotMatch(source, /Pressable,[\s\S]*SafeAreaView,[\s\S]*from "react-native"/);
});

await check("Home work area and bottom navigation respect live device context", async () => {
  const home = await read("src/screens/HomeScreen.tsx");
  const bottomNav = await read("src/components/FieldBottomNav.tsx");
  assert.match(home, /useFocusEffect/);
  assert.match(home, /refreshCurrentPlace/);
  assert.match(home, /title=\{currentPlace\}/);
  assert.match(home, /icon="map-pin"/);
  assert.match(home, /icon="calendar"/);
  assert.match(bottomNav, /useSafeAreaInsets/);
  assert.match(bottomNav, /Math\.max\(insets\.bottom, 8\)/);
  assert.match(bottomNav, /paddingBottom: bottomInset/);
});

await check("Mobile about surfaces retain the developer reference", async () => {
  const ui = await read("src/components/ui.tsx");
  const profile = await read("src/screens/ProfileScreen.tsx");
  const discover = await read("src/screens/DiscoverScreen.tsx");
  assert.match(ui, /Developed by/);
  assert.match(ui, /sajib\.dev\.cv/);
  assert.match(profile, /<DevelopmentCredit \/>/);
  assert.match(discover, /<DevelopmentCredit \/>/);
});

await check("Profile and chat image uploads use scoped picker access and resilient native transports", async () => {
  const [uploads, protectedImage, profile, home, chatList, chat, avatar] = await Promise.all([
    read("src/api/uploads.ts"),
    read("src/components/AuthenticatedImage.tsx"),
    read("src/screens/ProfileDetailsScreen.tsx"),
    read("src/screens/HomeScreen.tsx"),
    read("src/screens/ChatScreen.tsx"),
    readChatRoom(),
    read("src/chat/components/Avatar.tsx"),
  ]);
  assert.match(uploads, /manipulateAsync/);
  assert.match(uploads, /SaveFormat\.JPEG/);
  assert.match(uploads, /uploadNativeFileJson/);
  assert.match(uploads, /UploadType\.MULTIPART/);
  assert.match(uploads, /UploadType\.BINARY_CONTENT/);
  assert.match(uploads, /\[404, 405, 501\]/);
  assert.match(uploads, /from "expo-file-system"/);
  assert.match(uploads, /new File\(file\.uri\)/);
  assert.doesNotMatch(uploads, /form\.append\(field, file as unknown as Blob\)/);
  assert.match(profile, /prepareImageForUpload/);
  assert.match(profile, /uploadNativeBinaryFileJson/);
  assert.match(profile, /Verifying saved changes/);
  assert.match(profile, /tap Save again to retry/);
  assert.match(chat, /prepareImageForUpload/);
  assert.doesNotMatch(chat, /fetch\(picked\.uri\)/);
  assert.doesNotMatch(profile + chat, /requestMediaLibraryPermissionsAsync/);
  assert.match(protectedImage, /File\.downloadFileAsync/);
  assert.match(protectedImage, /Paths\.cache/);
  assert.match(protectedImage, /Authorization: `Bearer \$\{accessToken\}`/);
  assert.match(protectedImage, /await refresh\(\)/);
  for (const source of [avatar, chat]) assert.match(source, /AuthenticatedImage/);
  for (const source of [profile, home]) assert.match(source, /<Avatar /);
  assert.match(chatList, /photoKey=\{/);
  assert.doesNotMatch(profile + home + chatList + chat, /<Image[^>]+api\/(?:photos|chat-attachments)[^>]+Authorization/);
});

await check("Top-level navigation avoids duplicate back-stack routes and refreshes data on focus", async () => {
  const [navigation, bottomNav, home, profile, chat] = await Promise.all([
    read("src/navigation/index.tsx"),
    read("src/components/FieldBottomNav.tsx"),
    read("src/screens/HomeScreen.tsx"),
    read("src/screens/ProfileScreen.tsx"),
    read("src/screens/ChatScreen.tsx"),
  ]);
  assert.match(navigation, /animation:\s*"fade_from_bottom"/);
  assert.match(bottomNav, /navigation\.replace\(item\.route\)/);
  assert.match(home, /accessibilityLabel="Open field visits"/);
  assert.match(home, /navigation\.replace\("Visits"\)/);
  assert.match(profile, /useFocusEffect/);
  assert.match(chat, /useFocusEffect/);
});

await check("Offline-first app mutations are durable and automatically retried", async () => {
  const [database, queue, service, profile, chat] = await Promise.all([
    read("src/storage/database.ts"),
    read("src/sync/offlineQueue.ts"),
    read("src/sync/service.ts"),
    read("src/screens/ProfileDetailsScreen.tsx"),
    readChatRoom(),
  ]);
  assert.match(database, /pending_mutations/);
  assert.match(database, /app_cache/);
  assert.match(queue, /clientMutationId|CHAT_MESSAGE/);
  assert.match(service, /setInterval\(\(\) => void syncAppMutations\(\), 15_000\)/);
  assert.match(profile, /PROFILE_UPDATE/);
  assert.match(chat, /delivery: \{ state: "PENDING"/);
});

await check("Push alerts are opt-in, device scoped and backed by the production API", async () => {
  const [config, app, notificationService, callProvider, screen] = await Promise.all([
    read("app.config.js"),
    read("App.tsx"),
    read("src/notifications/service.ts"),
    read("src/calls/CallProvider.tsx"),
    read("src/screens/NotificationsScreen.tsx"),
  ]);
  assert.match(config, /expo-notifications/);
  assert.match(notificationService, /requestPermissionsAsync/);
  assert.match(notificationService, /\/api\/mobile\/push/);
  assert.match(notificationService, /AndroidImportance\.MAX/);
  assert.match(notificationService, /INCOMING_CALL_CATEGORY/);
  assert.match(app, /registerPushNotifications\(\)/);
  assert.match(callProvider, /addNotificationResponseReceivedListener/);
  assert.match(callProvider, /getLastNotificationResponseAsync/);
  assert.match(screen, /Alerts on this phone/);
});

await check("Enhanced chat supports search replies forwarding voice receipts and offline sending", async () => {
  const [screen, types] = await Promise.all([readChatRoom(), read("src/chat/types.ts")]);
  assert.match(screen, /Search this conversation/);
  assert.match(screen, /replyToMessageId/);
  assert.match(screen, /forwardedFromMessageId/);
  assert.match(screen, /useAudioRecorder/);
  assert.match(screen, /mediaTypes: \["images", "videos"\]/);
  assert.match(screen, /useVideoPlayer/);
  assert.match(screen, /<VideoView/);
  assert.match(screen, /Seen by \$\{item\.delivery\?\.readByCount/);
  assert.match(screen, /action: "REACT"/);
  assert.match(screen, /<ForwardSheet/);
  assert.match(screen, /inverted/);
  assert.match(screen, /Go to the newest message/);
  assert.match(screen, /isMeteringEnabled: true/);
  assert.match(screen, /openOutbox\(\)/);
  assert.match(types, /"PENDING" \| "DELIVERED" \| "READ"/);
});

await check("checked-in tracking is battery-aware and stays under the admin's 45 s freshness limit", async () => {
  const [env, service, policy, plan] = await Promise.all([read("src/config/env.ts"), read("src/tracking/service.ts"), read("src/tracking/policy.ts"), read("src/tracking/powerPlan.ts")]);
  assert.match(env, /POLICY_RECHECK_MS: 60_000/);
  assert.match(env, /HEALTH_REPORT_MS: 60_000/);
  assert.match(service, /ENV\.HEALTH_REPORT_MS/);
  // One fixed GPS request every 10 s; it is never re-registered at runtime
  // (that stalled Android background delivery). Only the upload pace adapts.
  assert.match(env, /LOCATION_SAMPLE_MS: 10_000/);
  assert.match(plan, /SAMPLE_MS: 10_000/);
  assert.match(plan, /MOVING_UPLOAD_MS: 20_000/);
  assert.match(plan, /SLOW_UPLOAD_MS: 30_000/);
  assert.match(service, /timeInterval: ENV\.LOCATION_SAMPLE_MS/);
  assert.match(service, /accuracy: Location\.Accuracy\.High,/);
  assert.doesNotMatch(plan, /priority: "BALANCED"/);
  assert.doesNotMatch(service, /async function applyPlan/);
  const task = service.slice(service.indexOf("async function handleLocationTask"), service.indexOf("if (!TaskManager.isTaskDefined(LOCATION_TASK_NAME))"));
  assert.doesNotMatch(task, /startLocationUpdatesAsync|stopLocationUpdatesAsync|getNativeReliabilityEvidence|refreshBatteryIfDue/);
  assert.match(service, /distanceInterval: 0/);
  assert.match(service, /pausesUpdatesAutomatically: false/);
  // Uploads are paced, not sent after every fix.
  assert.match(service, /uploadIfDue\(runtime\.trackingSessionId, motionChanged\)/);
  assert.match(policy, /shouldTrack: true/);
  assert.match(policy, /Active checked-in work session/);
});

await check("the location task never waits (a stuck task blocks every later point)", async () => {
  const service = await read("src/tracking/service.ts");
  const start = service.indexOf("async function handleLocationTask");
  const end = service.indexOf("if (!TaskManager.isTaskDefined(LOCATION_TASK_NAME))", start);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(service.slice(start, end), /await/);
  assert.match(service, /refreshPlaceLabelInBackground\(base\)/);
});

await check("tracking telemetry is session-scoped and cannot inherit a prior visit's last point", async () => {
  const [database, queue, uploader, health] = await Promise.all([
    read("src/storage/database.ts"),
    read("src/tracking/queue.ts"),
    read("src/tracking/uploader.ts"),
    read("src/tracking/health.ts"),
  ]);
  assert.match(database, /tracking_sequence/);
  assert.match(queue, /sessionChanged/);
  assert.match(queue, /sessionChanged \? null : previous\?\.last_captured_at/);
  assert.match(queue, /sessionChanged \? null : previous\?\.last_sequence_number/);
  assert.match(uploader, /sequenceNumber/);
  assert.match(health, /lastSequenceNumber/);
});

await check("device-health evidence includes hardware identity for administrator reliability guidance", async () => {
  const health = await read("src/tracking/health.ts");
  assert.match(health, /from "expo-device"/);
  assert.match(health, /manufacturer: Device\.manufacturer/);
  assert.match(health, /modelName: Device\.modelName/);
  assert.match(health, /osVersion: Device\.osVersion/);
});

await check("chat keeps work-context metadata private from the employee message bubble", async () => {
  const room = await readChatRoom();
  assert.doesNotMatch(room, /Visit context confirmed|visitContextText|styles\.visitContext/);
  assert.match(room, /getMessageLocationSnapshot\(\)/);
  assert.match(room, /locationMode: location \? "WORK_SESSION_AUTO"/);
});

await check("every screen takes its colours from the theme and the look can be changed in Profile", async () => {
  const files = [
    "App.tsx",
    ...["Login", "Consent", "Home", "Visits", "Chat", "ChatRoom", "Discover", "Profile", "ProfileDetails", "Notifications", "Performance", "Appearance", "AppVersion", "BackgroundLocation"].map((name) => `src/screens/${name}Screen.tsx`),
    ...["ui", "Dial", "FieldBottomNav", "LocationOffGate", "UpdateOverlay", "AppUpdateCard", "SyncStatus", "NotificationAccessCard", "TrackingReliabilityCard"].map((name) => `src/components/${name}.tsx`),
    ...["Avatar", "ChatSheet", "Composer", "ForwardSheet", "MessageMenu", "RecorderRow", "TypingDots", "VoiceMessage", "Waveform"].map((name) => `src/chat/components/${name}.tsx`),
    "src/calls/CallScreen.tsx",
  ];
  for (const file of files) assert.doesNotMatch(await read(file), /#[0-9A-Fa-f]{6}\b|rgba?\(/, file);
  const [app, profile, theme, appearance, navigation] = await Promise.all([
    read("App.tsx"), read("src/screens/ProfileScreen.tsx"), read("src/theme/index.tsx"), read("src/screens/AppearanceScreen.tsx"), read("src/navigation/index.tsx"),
  ]);
  assert.match(app, /<ThemeKeeper \/>/);
  assert.match(profile, /navigate\("Appearance"\)/);
  assert.match(navigation, /component=\{AppearanceScreen\}/);
  assert.match(appearance, /setAppearance\(\{ mode: item\.mode \}\)/);
  assert.match(theme, /themeFor\(choice\)/);
});

await check("Performance and staged roadmap features are reachable", async () => {
  const [navigation, visits, performance, discover] = await Promise.all([
    read("src/navigation/index.tsx"),
    read("src/screens/VisitsScreen.tsx"),
    read("src/screens/PerformanceScreen.tsx"),
    read("src/screens/DiscoverScreen.tsx"),
  ]);
  assert.match(navigation, /PerformanceScreen/);
  assert.match(visits, /navigation\.(?:navigate|push)\("Performance"\)/);
  assert.match(performance, /\/api\/mobile\/performance/);
  assert.match(discover, /Smart visit workflow/);
  assert.match(discover, /Daily visit planner/);
  assert.match(discover, /Expense claims/);
});

await check("phase 3 telemetry is durable, authenticated and non-blocking", async () => {
  const [telemetry, database, client, navigation, image, app] = await Promise.all([
    read("src/telemetry/performance.ts"),
    read("src/storage/database.ts"),
    read("src/api/client.ts"),
    read("src/navigation/index.tsx"),
    read("src/components/AuthenticatedImage.tsx"),
    read("App.tsx"),
  ]);
  assert.match(database, /CREATE TABLE IF NOT EXISTS performance_events/);
  assert.match(telemetry, /Authorization: `Bearer \$\{access\}`/);
  assert.match(telemetry, /MOBILE_CRASH/);
  assert.match(client, /MOBILE_API/);
  assert.match(navigation, /MOBILE_SCREEN/);
  assert.match(image, /PHOTO_FAILURE/);
  assert.match(app, /flushPerformanceEvents/);
});

const failures = checks.filter((item) => item.result === "FAIL");
console.log(JSON.stringify({ audit: "Harrington Field production source audit", passCount: checks.length - failures.length, failureCount: failures.length, result: failures.length ? "FAIL" : "PASS", failures }, null, 2));
if (failures.length) process.exitCode = 1;
