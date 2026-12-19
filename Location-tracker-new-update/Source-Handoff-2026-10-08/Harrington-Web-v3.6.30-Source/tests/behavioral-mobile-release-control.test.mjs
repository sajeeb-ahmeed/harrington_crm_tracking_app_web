import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { assessMobileRelease } from "../lib/domain/mobile-release-policy.ts";

const policy = {
  minimumBuild: 18,
  currentAppVersion: "1.4.0",
  currentRuntimeVersion: "1.4.0",
  latestUpdateId: "01a0e20d-453b-71d4-a119-bfc322defeb5",
  androidApkUrl: null,
  enforcement: "WARN",
};

test("mobile release control separates silent OTA from native APK upgrades", () => {
  const current = assessMobileRelease({ buildNumber: 18, runtimeVersion: "1.4.0", updateId: policy.latestUpdateId }, policy);
  assert.equal(current.compliant, true);
  assert.equal(current.action, "CURRENT");

  const ota = assessMobileRelease({ buildNumber: 18, runtimeVersion: "1.4.0", updateId: null }, policy);
  assert.equal(ota.otaPending, true);
  assert.equal(ota.action, "APPLY_OTA");

  const native = assessMobileRelease({ buildNumber: 17, runtimeVersion: "1.3.2", updateId: null }, policy);
  assert.equal(native.nativeUpdateRequired, true);
  assert.equal(native.action, "INSTALL_APK");
});

test("device center and native release gate expose auditable release evidence", async () => {
  const [route, center, health] = await Promise.all([
    readFile(new URL("../app/api/admin-devices/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/crm/enterprise/DeviceReleaseCenter.tsx", import.meta.url), "utf8"),
    readFile(new URL("../../Harrington-Mobile-v1.4.0-build23-Source/src/tracking/health.ts", import.meta.url), "utf8"),
  ]);
  assert.match(route, /MOBILE_RELEASE_POLICY_UPDATED/);
  assert.match(route, /REQUIRE_UPDATE/);
  assert.match(center, /Device & release control/);
  assert.match(center, /APK required/);
  assert.match(health, /Updates\.runtimeVersion/);
  assert.match(health, /Updates\.updateId/);
});
