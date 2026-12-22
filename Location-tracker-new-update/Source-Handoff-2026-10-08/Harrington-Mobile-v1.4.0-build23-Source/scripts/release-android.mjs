#!/usr/bin/env node
// Publishes a new Harrington Field version. Installed phones (1.5.3 and newer)
// then update themselves: see plugins/android/AppUpdate.kt.
//
//   1. Raise `version` and `versionCode` (the source audit lists every place).
//   2. npm run release:android
//
// Options:
//   --build <id>   publish an EAS build that already exists
//   --dry-run      check everything, but do not upload or publish
//   --optional     do not require the update: older builds keep working and
//                  only see the update card. By default every older build is
//                  refused (sign-in, check-in, uploads) until it updates, and
//                  the app opens on its "A required update is ready" page.
//
// Needs: `npx eas-cli login`, and SSH access to the server. The SSH host is
// `hvps` unless HARRINGTON_SSH_HOST says otherwise.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

const SSH = process.env.HARRINGTON_SSH_HOST || "hvps";
const DATABASE = process.env.HARRINGTON_DB_CONTAINER || "8xahqiighuaop3pzuaafjwer";
const SITE = "https://marketing.harrington.international";
const FOLDER = "/opt/harrington-downloads/files";
const EAS = "eas-cli@22.2.0";
const PACKAGE = "com.harrington.field";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const dryRun = args.includes("--dry-run");
const required = !args.includes("--optional");
const root = path.resolve(import.meta.dirname, "..");
const config = createRequire(import.meta.url)("../app.config.js")({ config: {} });
const version = config.version;
const versionCode = config.android.versionCode;

const fail = (message) => { console.error(`\nSTOPPED: ${message}`); process.exit(1); };
const step = (message) => console.log(`\n> ${message}`);
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const run = (command, parameters, options = {}) => execFileSync(command, parameters, {
  cwd: root, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024, ...options,
});
// EAS_NO_VCS uploads this folder only; the whole repository takes too long.
const eas = (...parameters) => JSON.parse(run(
  `npx --yes ${EAS} ${parameters.join(" ")} --json`, [], { shell: true, env: { ...process.env, EAS_NO_VCS: "1", EAS_PROJECT_ROOT: root } },
));
const ssh = (script, input) => run("ssh", [SSH, script], input === undefined ? {} : { input });

function liveRelease() {
  // Straight from the server, so a DNS or Cloudflare cache cannot mislead.
  return fetch(`${SITE}/api/mobile/release`, { headers: { "X-Harrington-Build-Number": String(versionCode) } })
    .then((response) => response.json());
}
/** The classes*.dex files of an APK, or the file `only` when given. */
function classNames(apk, only) {
  const files = [];
  const end = apk.lastIndexOf(Buffer.from("504b0506", "hex"));
  let at = apk.readUInt32LE(end + 16);
  for (let index = apk.readUInt16LE(end + 10); index > 0; index -= 1) {
    const nameLength = apk.readUInt16LE(at + 28);
    const name = apk.toString("utf8", at + 46, at + 46 + nameLength);
    if (only ? name === only : /^classes\d*\.dex$/.test(name)) {
      const header = apk.readUInt32LE(at + 42);
      const start = header + 30 + apk.readUInt16LE(header + 26) + apk.readUInt16LE(header + 28);
      const data = apk.subarray(start, start + apk.readUInt32LE(at + 20));
      files.push(apk.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data));
    }
    at += 46 + nameLength + apk.readUInt16LE(at + 30) + apk.readUInt16LE(at + 32);
  }
  return files;
}
function newer(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0);
  }
  return false;
}

if (!/^\d+(\.\d+){1,3}$/.test(version) || !Number.isInteger(versionCode)) fail("app.config.js has no valid version.");
const before = await liveRelease();
console.log(`Publishing ${version} (build ${versionCode}). Live now: ${before.policy.currentAppVersion}.`);
if (!newer(version, before.policy.currentAppVersion)) {
  fail(`${version} is not newer than the live version. Raise version and versionCode first.`);
}

step("Checking the source");
// Without this file the app installs and runs, but no push message ever arrives.
const firebase = path.join(root, "google-services.json");
if (!existsSync(firebase)) fail("google-services.json is missing. Download it from the Firebase project settings.");
if (!JSON.parse(readFileSync(firebase, "utf8")).client.some((item) => item.client_info.android_client_info.package_name === PACKAGE)) {
  fail(`google-services.json is not for ${PACKAGE}.`);
}
try {
  run(process.execPath, ["scripts/production-source-audit.mjs"]);
} catch (error) {
  fail(`the source audit does not pass.\n${String(error.stdout ?? "").slice(-1_500)}`);
}

let buildId = option("--build");
if (!buildId) {
  if (dryRun) fail("--dry-run needs --build <id>.");
  step("Building in the cloud (about 10 minutes)");
  buildId = eas("build", "--profile production-apk", "--platform android", "--non-interactive", "--no-wait")[0].id;
}
let build = eas("build:view", buildId);
for (; !["FINISHED", "ERRORED", "CANCELED"].includes(build.status); build = eas("build:view", buildId)) await wait(20_000);
if (build.status !== "FINISHED") fail(`build ${buildId} ended as ${build.status}.`);
if (build.appVersion !== version || Number(build.appBuildVersion) !== versionCode) {
  fail(`build ${buildId} is ${build.appVersion} (${build.appBuildVersion}), not ${version} (${versionCode}).`);
}

const work = mkdtempSync(path.join(tmpdir(), "harrington-release-"));
try {
  step("Downloading the APK");
  const response = await fetch(build.artifacts.applicationArchiveUrl);
  if (!response.ok) fail(`download failed (${response.status}).`);
  const apk = path.join(work, "app.apk");
  writeFileSync(apk, Buffer.from(await response.arrayBuffer()));
  const bytes = readFileSync(apk);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length < 10_000_000 || bytes.subarray(0, 2).toString() !== "PK") fail("the downloaded file is not an APK.");
  console.log(`${(bytes.length / 1e6).toFixed(1)} MB, sha256 ${sha256.slice(0, 16)}…`);
  // Without this class every background restart crashes the app (1.5.5 and older).
  // Our loader must be in the APK and named in its manifest. Without it a
  // background restart crashes (1.5.5) or positions stop once the app is opened (1.5.6).
  const loader = "com.harrington.field.WorkSessionAppLoader";
  if (!classNames(bytes).some((dex) => dex.includes(loader.replaceAll(".", "/")))) fail("the build lost WorkSessionAppLoader. Check the keep rules in plugins/withProductionAndroidHardening.js.");
  const manifest = classNames(bytes, "AndroidManifest.xml")[0] ?? Buffer.alloc(0);
  if (![Buffer.from(loader, "utf16le"), Buffer.from(loader, "utf8")].some((name) => manifest.includes(name))) fail("the manifest does not name WorkSessionAppLoader as the background loader.");
  if (dryRun) { console.log(`\nDry run: ${PACKAGE} ${version} is ready to publish.`); process.exit(0); }

  step("Uploading to your server");
  const file = `harrington-field-${version}.apk`;
  run("scp", ["-q", apk, `${SSH}:${FOLDER}/.upload.apk`]);
  ssh(`set -e; cd ${FOLDER}; echo "${sha256}  .upload.apk" | sha256sum -c --quiet; chmod 644 .upload.apk; cp .upload.apk .latest.apk; mv .upload.apk ${file}; mv .latest.apk harrington-field.apk; mkdir -p ../retired; for old in harrington-field-*.apk; do [ "$old" = "${file}" ] || mv -f "$old" ../retired/; done`);
  // Only the newest APK stays served. Every older link now redirects to it
  // (see deploy/vps/downloads/nginx.conf), so no old version can be downloaded.

  step("Checking the public download");
  const url = `${SITE}/downloads/${file}`;
  const check = await fetch(url);
  const served = createHash("sha256").update(Buffer.from(await check.arrayBuffer())).digest("hex");
  if (!check.ok || served !== sha256) fail(`${url} does not serve the uploaded file (${check.status}). Nothing was published.`);

  step("Publishing");
  // version and url are validated above, so they are safe inside the statement.
  ssh(`docker exec -i ${DATABASE} sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" harrington_crm' 2>/dev/null`, `
START TRANSACTION;
UPDATE crm_system_settings SET data = JSON_SET(data, '$.value', '${url}') WHERE record_key = 'mobile.latest_android_apk_url';
UPDATE crm_system_settings SET data = JSON_SET(data, '$.value', '${version}') WHERE record_key = 'mobile.current_app_version';
${required ? `UPDATE crm_system_settings SET data = JSON_SET(data, '$.value', ${versionCode}) WHERE record_key = 'mobile.minimum_supported_build' AND CAST(JSON_UNQUOTE(data->'$.value') AS UNSIGNED) < ${versionCode};` : ""}
COMMIT;
`);
  const after = await liveRelease();
  if (after.policy.currentAppVersion !== version || after.policy.androidApkUrl !== url || (required && after.policy.minimumBuild < versionCode)) {
    fail(`the server still announces ${after.policy.currentAppVersion} at ${after.policy.androidApkUrl}. Remove MOBILE_ANDROID_APK_URL in Coolify: it overrides this setting.`);
  }
  console.log(`\nPUBLISHED ${version} (build ${versionCode})`);
  console.log(`New phones:       ${SITE}/downloads/harrington-field.apk`);
  console.log(required
    ? `Installed phones: build ${versionCode} is now required. Older apps open on the update page and update in the app.`
    : "Installed phones: download it on Wi-Fi and install it after check-out.");
} finally {
  rmSync(work, { recursive: true, force: true });
}
