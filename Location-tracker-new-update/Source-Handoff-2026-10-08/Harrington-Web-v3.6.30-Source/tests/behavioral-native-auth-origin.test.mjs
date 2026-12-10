import assert from "node:assert/strict";
import test from "node:test";
import { isNativeTokenAuthRequest, resolveNativeClientPlatform, selectRefreshCredential } from "../lib/request-security.ts";

test("native JSON login, refresh, and logout are recognized as token auth", () => {
  for (const request of [
    { path: "/api/local-login", method: "POST" },
    { path: "/api/local-login", method: "DELETE" },
    { path: "/api/auth/refresh", method: "POST" },
  ]) {
    assert.equal(isNativeTokenAuthRequest({ ...request, platform: "native", contentType: "application/json" }), true);
  }
});

test("native auth compatibility cannot bypass other protected API routes", () => {
  assert.equal(isNativeTokenAuthRequest({ path: "/api/users", method: "POST", platform: "native", contentType: "application/json" }), false);
  assert.equal(isNativeTokenAuthRequest({ path: "/api/local-login", method: "POST", platform: "web", contentType: "application/json" }), false);
  assert.equal(isNativeTokenAuthRequest({ path: "/api/local-login", method: "POST", platform: "native", contentType: "text/plain" }), false);
});

test("native login survives a reverse proxy dropping the platform header", () => {
  assert.equal(resolveNativeClientPlatform(null, "native"), true);
  assert.equal(resolveNativeClientPlatform(null, "android"), true);
  assert.equal(resolveNativeClientPlatform("ios", undefined), true);
  assert.equal(resolveNativeClientPlatform(null, "web"), false);
});

test("native refresh credentials never fall back to or prefer stale web cookies", () => {
  assert.equal(selectRefreshCredential({ nativeClient: true, nativeRefreshToken: "native-current", cookieRefreshToken: "cookie-stale" }), "native-current");
  assert.equal(selectRefreshCredential({ nativeClient: true, nativeRefreshToken: "", cookieRefreshToken: "cookie-stale" }), "");
  assert.equal(selectRefreshCredential({ nativeClient: false, nativeRefreshToken: "native-untrusted", cookieRefreshToken: "cookie-current" }), "cookie-current");
});
