import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const mobileRoot = new URL("../../Harrington-Mobile-v1.4.0-build23-Source/", import.meta.url);
const readMobile = (path) => readFile(new URL(path, mobileRoot), "utf8");

test("incoming calls carry a short-lived dedicated push route", async () => {
  const [runtime, push, notify] = await Promise.all([
    read("lib/domain/call-runtime.ts"),
    read("lib/push.ts"),
    read("lib/notify.ts"),
  ]);
  assert.match(runtime, /channelId:\s*"calls-v2"/);
  assert.match(runtime, /categoryId:\s*"incoming-call"/);
  assert.match(runtime, /ttlSeconds:\s*remainingRingSeconds\(call\)/);
  assert.match(runtime, /callId:\s*call\.id/);
  // Phones that ring by themselves get a silent message; the others, and those
  // that do not confirm ringing, get the ordinary notification.
  assert.match(runtime, /sendSilentPushToUsers\(recipients, callAlertData\(call\), \{[^}]*ringsBySilentPush: true/);
  assert.match(runtime, /sendPushToUsers\(recipients, plainCallAlert\(call\), \{ ringsBySilentPush: false/);
  assert.match(runtime, /CHAT_CALL_ENDED/);
  assert.match(push, /channelId/);
  assert.match(push, /categoryId/);
  assert.match(notify, /input\.push\?\.data/);
});

test("installed mobile clients register push and resume calls opened from notifications", async () => {
  const [app, service, provider, realtime] = await Promise.all([
    readMobile("App.tsx"),
    readMobile("src/notifications/service.ts"),
    readMobile("src/calls/CallProvider.tsx"),
    readMobile("src/chat/realtime.ts"),
  ]);
  assert.match(app, /registerPushNotifications\(\)/);
  assert.match(service, /AndroidImportance\.MAX/);
  assert.match(service, /INCOMING_CALL_CHANNEL\s*=\s*"calls-v2"/);
  assert.match(service, /NOTIFICATION_RINGTONE/);
  assert.match(service, /INCOMING_CALL_CATEGORY/);
  assert.match(provider, /addNotificationResponseReceivedListener/);
  assert.match(provider, /getLastNotificationResponseAsync/);
  assert.match(provider, /openFromAlert\(alert, response\.actionIdentifier === ANSWER_CALL_ACTION\)/);
  assert.match(realtime, /handshakeToken\(\)\.then\(\(token\) => send\(\{ token, platform: "native" \}\)\)/);
  assert.match(realtime, /transports:\s*\["polling", "websocket"\]/);
  assert.match(realtime, /tryAllTransports:\s*true/);
});

test("phase four provides native Telecom, killed-app handoff, ICE recovery and diagnostics", async () => {
  const [app, nativeCalling, backgroundTask, provider, config, manifest, runtime] = await Promise.all([
    readMobile("App.tsx"),
    readMobile("src/calls/nativeCalling.ts"),
    readMobile("src/calls/backgroundIncomingCall.ts"),
    readMobile("src/calls/CallProvider.tsx"),
    readMobile("app.config.js"),
    readMobile("android/app/src/main/AndroidManifest.xml"),
    read("lib/domain/call-runtime.ts"),
  ]);
  assert.match(app, /registerIncomingCallBackgroundTask/);
  assert.match(nativeCalling, /RNCallKeep\.setup/);
  assert.match(nativeCalling, /displayIncomingCall/);
  assert.match(nativeCalling, /selfManaged:\s*true/);
  assert.match(nativeCalling, /setCurrentCallActive/);
  assert.match(nativeCalling, /reportEndCallWithUUID/);
  assert.match(backgroundTask, /Notifications\.registerTaskAsync/);
  assert.match(backgroundTask, /readIncomingCall\(payload\)/);
  assert.match(backgroundTask, /CHAT_CALL_ENDED/);
  assert.match(provider, /NetInfo\.addEventListener/);
  assert.match(provider, /createOffer\(\{ iceRestart: true \}\)/);
  assert.match(provider, /MEDIA_CONNECTED/);
  assert.match(provider, /ICE_RESTART_FAILED/);
  assert.match(config, /FOREGROUND_SERVICE_MICROPHONE/);
  assert.match(config, /USE_FULL_SCREEN_INTENT/);
  assert.match(manifest, /android\.permission\.USE_FULL_SCREEN_INTENT/);
  assert.match(runtime, /call:diagnostic/);
  assert.match(runtime, /callerName: profileName/);
  assert.match(runtime, /socket\.on\("call:ringing"/);
  assert.match(runtime, /endReason/);
});

test("profile photos use a binary native transport with safe old-server fallback", async () => {
  const [photos, uploads, profile] = await Promise.all([
    read("app/api/photos/route.ts"),
    readMobile("src/api/uploads.ts"),
    readMobile("src/screens/ProfileDetailsScreen.tsx"),
  ]);
  assert.match(photos, /export async function PUT/);
  assert.match(photos, /request\.arrayBuffer\(\)/);
  assert.match(uploads, /UploadType\.BINARY_CONTENT/);
  assert.match(uploads, /\[404, 405, 501\]/);
  assert.match(profile, /uploadNativeBinaryFileJson/);
});

test("company-device push ownership is reconciled during handover and logout", async () => {
  const [route, auth] = await Promise.all([
    read("app/api/mobile/push/route.ts"),
    readMobile("src/api/auth.ts"),
  ]);
  assert.match(route, /deviceId, userId: \{ \$ne: actor\.id \}, enabled: true/);
  assert.match(auth, /revokePushDevice\(accessToken\)/);
  assert.match(auth, /action: "UNREGISTER"/);
});

test("chat notices wake a sleeping phone and pop up on its screen", async () => {
  const [chat, notify, push, mobile] = await Promise.all([
    read("app/api/chat/route.ts"),
    read("lib/notify.ts"),
    read("lib/push.ts"),
    readMobile("src/notifications/service.ts"),
  ]);
  // Android holds an ordinary push back until a sleeping phone is used again.
  assert.match(chat, /const CHAT_PUSH = \{ priority: "high", channelId: "operations" \}/);
  const notices = chat.split("\n").filter((line) => line.includes("await notifyUsers("));
  assert.equal(notices.length, 4);
  for (const line of notices) assert.match(line, /push: CHAT_PUSH/);
  assert.match(notify, /priority: input\.push\?\.priority \?\?/);
  assert.match(mobile, /setNotificationChannelAsync\("operations"/);
  // Nobody waits for a push, so what Expo refuses must reach the log.
  assert.match(push, /event: "push_refused"/);
  assert.match(push, /event: "push_failed"/);
});
