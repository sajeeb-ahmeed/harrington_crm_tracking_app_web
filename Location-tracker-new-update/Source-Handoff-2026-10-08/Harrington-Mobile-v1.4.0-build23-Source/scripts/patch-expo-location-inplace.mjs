// Defensive fix for a stall in expo-location's background delivery.
//
// While the app is in the background, expo-location buffers locations and
// reports them to JavaScript in batches. It drops locations whose timestamp is
// not newer than the last reported one, but when EVERY buffered location is
// dropped it never clears the buffer, so nothing is ever reported again (a
// repeated cached fix with an old timestamp does this). This patch clears the
// buffer in that case.
//
// An earlier version of this script also allowed re-registering a running
// location request from the background. Harrington Field no longer changes its
// location request at runtime (that stalled delivery in testing), so that part
// is retired, and undone here if an older install still carries it.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const base = path.join(root, "node_modules", "expo-location", "android", "src", "main", "java", "expo", "modules", "location");
const modulePath = path.join(base, "LocationModule.kt");
const consumerPath = path.join(base, "taskConsumers", "LocationTaskConsumer.kt");
const retiredMarker = "HARRINGTON_IN_PLACE_REQUEST_UPDATE";
const deferMarker = "HARRINGTON_DEFERRED_BUFFER_NEVER_STALLS";
const checkOnly = process.argv.includes("--check");
const fail = (message) => { throw new Error(`[expo-location deferred-buffer patch] ${message}`); };

let moduleSource = fs.readFileSync(modulePath, "utf8");
let consumerSource = fs.readFileSync(consumerPath, "utf8");

const retiredModuleGate = `      // ${retiredMarker}: a task that is already running may change its location
      // request from the background (no new foreground service is started).
      if (
        !AppForegroundedSingleton.isForegrounded &&
        options.foregroundService != null &&
        !mTaskManager.taskHasConsumerOfClass(taskName, LocationTaskConsumer::class.java)
      ) {
        throw ForegroundServiceStartNotAllowedException()
      }`;
const stockModuleGate = `      if (!AppForegroundedSingleton.isForegrounded && options.foregroundService != null) {
        throw ForegroundServiceStartNotAllowedException()
      }`;
const retiredSetOptions = `    // ${retiredMarker}: leave a running foreground service alone; re-calling
    // startForeground() from the background can be rejected on Android 14.
    // Only (re)start it when it is not running (that path keeps its own
    // background-access guard).
    if (mService == null) {
      maybeStartForegroundService()
    }`;
const stockSetOptions = `    // Restart foreground service if its option has changed.
    maybeStartForegroundService()`;

const deferredReport = `    if (data.isNotEmpty()) {
      // Save last reported location, reset the distance and clear a list of locations.
      mLastReportedLocation = mDeferredLocations[mDeferredLocations.size - 1]
      mDeferredDistance = 0.0
      mDeferredLocations.clear()

      // Schedule new job.
      taskManagerUtils.scheduleJob(context, mTask, data)
    }`;
const patchedDeferredReport = `${deferredReport} else {
      // ${deferMarker}: every buffered location was a duplicate or older than
      // the last report. Drop them so the buffer cannot stall delivery forever.
      mDeferredDistance = 0.0
      mDeferredLocations.clear()
    }`;

const clean = !moduleSource.includes(retiredMarker) && !consumerSource.includes(retiredMarker);
const applied = clean && consumerSource.includes(deferMarker);
if (checkOnly) {
  if (!applied) fail("deferred-buffer fix missing, or the retired in-place patch is still present.");
  console.log("expo-location deferred-buffer patch: verified");
  process.exit(0);
}
if (applied) {
  console.log("expo-location deferred-buffer patch: already applied");
  process.exit(0);
}

moduleSource = moduleSource.replace(retiredModuleGate, stockModuleGate);
consumerSource = consumerSource.replace(retiredSetOptions, stockSetOptions);
if (moduleSource.includes(retiredMarker) || consumerSource.includes(retiredMarker)) {
  fail("could not undo the retired in-place patch; reinstall expo-location.");
}
if (!consumerSource.includes(deferMarker)) {
  if (!consumerSource.includes(deferredReport)) fail("deferred report block not found; review before upgrading expo-location.");
  consumerSource = consumerSource.replace(deferredReport, patchedDeferredReport);
}

fs.writeFileSync(modulePath, moduleSource);
fs.writeFileSync(consumerPath, consumerSource);
console.log("expo-location deferred-buffer patch: applied");
