import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packagePath = path.join(root, "node_modules", "react-native-callkeep", "package.json");
const modulePath = path.join(root, "node_modules", "react-native-callkeep", "android", "src", "main", "java", "io", "wazo", "callkeep", "RNCallKeepModule.java");
const checkOnly = process.argv.includes("--check");
const supportedVersion = "4.3.16";
const displayIncomingCallExport = `    @ReactMethod
    public void displayIncomingCall(String uuid, String number, String callerName) {
        this.displayIncomingCall(uuid, number, callerName, false, null);
    }`;
const patchedDisplayIncomingCallHelper = `    // HARRINGTON_NEW_ARCH_CALLKEEP_V1: keep the convenience overload native-only.
    // React Native's TurboModule parser rejects two @ReactMethod exports with
    // the same Java name. JavaScript uses the four-argument export below.
    public void displayIncomingCall(String uuid, String number, String callerName) {
        this.displayIncomingCall(uuid, number, callerName, false, null);
    }`;
const startCallExport = `    @ReactMethod
    public void startCall(String uuid, String number, String callerName) {
        this.startCall(uuid, number, callerName, false, null);
    }`;
const patchedStartCallHelper = `    // HARRINGTON_NEW_ARCH_CALLKEEP_START_V1: keep the convenience overload native-only.
    // JavaScript calls the four-argument export on Android.
    public void startCall(String uuid, String number, String callerName) {
        this.startCall(uuid, number, callerName, false, null);
    }`;
const endsTheApp = `       // This line will kill the android process after ending all calls
       android.os.Process.killProcess(android.os.Process.myPid());`;
const patchedKeepsTheApp = `       // HARRINGTON_KEEP_TRACKING_V1: the library ended the whole process here. Closing
       // the app after a call then stopped location tracking for hours.`;

const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
if (packageJson.version !== supportedVersion) {
  throw new Error(`Unsupported react-native-callkeep ${packageJson.version}; review the Android new-architecture patch before installing.`);
}

let source = await readFile(modulePath, "utf8");
const patches = [
  ["HARRINGTON_NEW_ARCH_CALLKEEP_V1", displayIncomingCallExport, patchedDisplayIncomingCallHelper],
  ["HARRINGTON_NEW_ARCH_CALLKEEP_START_V1", startCallExport, patchedStartCallHelper],
  ["HARRINGTON_KEEP_TRACKING_V1", endsTheApp, patchedKeepsTheApp],
];

for (const [marker, original, replacement] of patches) {
  if (source.includes(marker)) continue;
  if (checkOnly) {
    throw new Error(`react-native-callkeep Android new-architecture patch is missing: ${marker}`);
  }
  if (!source.includes(original)) {
    throw new Error(`react-native-callkeep Android source changed; patch was not applied: ${marker}`);
  }
  source = source.replace(original, replacement);
}

if (!checkOnly) await writeFile(modulePath, source, "utf8");
console.log(`react-native-callkeep Android new-architecture patch: ${checkOnly ? "verified" : "applied"}`);
