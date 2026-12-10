import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const locationRoot = path.join(root, "node_modules", "expo-location");
const packagePath = path.join(locationRoot, "package.json");
const consumerPath = path.join(
  locationRoot,
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "location",
  "taskConsumers",
  "LocationTaskConsumer.kt",
);
const servicePath = path.join(
  locationRoot,
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "location",
  "services",
  "LocationTaskService.kt",
);

const checkOnly = process.argv.includes("--check");
const marker = "HARRINGTON_FGS_SYNCHRONOUS_START";
const previousBootMarker = "HARRINGTON_FGS_BOOT_RECOVERY_V2";
const bootMarker = "HARRINGTON_FGS_BOOT_RECOVERY_V3";

const fail = (message) => {
  throw new Error(`[expo-location Android patch] ${message}`);
};

if (!fs.existsSync(packagePath)) {
  fail("expo-location is not installed; run npm install first.");
}

const installed = JSON.parse(fs.readFileSync(packagePath, "utf8"));
const reviewedVersions = new Set(["57.0.13", "57.0.14", "57.0.20"]);
if (!reviewedVersions.has(installed.version)) {
  fail(
    `expected a reviewed expo-location version (${[...reviewedVersions].join(", ")}) but found ${installed.version}; review the native patch before upgrading.`,
  );
}

let consumer = fs.readFileSync(consumerPath, "utf8");
let service = fs.readFileSync(servicePath, "utf8");

const synchronousPatchPresent = consumer.includes(marker) && service.includes(marker);
const backgroundBootGate = `    if (
      !AppForegroundedSingleton.isForegrounded &&
      !hasBackgroundForegroundServiceAccess()
    ) {
      Log.w(TAG, "Foreground location task cannot be started until required access is restored")
      return
    }`;
const alreadyPatched =
  synchronousPatchPresent && consumer.includes(bootMarker) && consumer.includes(backgroundBootGate);
if (checkOnly) {
  if (!alreadyPatched) fail("required foreground-service patch is not applied.");
  console.log("expo-location Android foreground-service patch: verified");
  process.exit(0);
}
if (alreadyPatched) {
  console.log("expo-location Android foreground-service patch: already applied");
  process.exit(0);
}

const originalDidRegister = `  override fun didRegister(task: TaskInterface) {
    mTask = task
    startLocationUpdates()
    maybeStartForegroundService()
  }`;
const patchedDidRegister = `  override fun didRegister(task: TaskInterface) {
    mTask = task
    // ${marker}: a task restored after MY_PACKAGE_REPLACED can be registered
    // while Android still considers the app backgrounded. Starting a location
    // foreground service in that state is forbidden and can terminate the app.
    if (shouldUseForegroundService(task.options) && !AppForegroundedSingleton.isForegrounded) {
      Log.w(TAG, "Deferring foreground location task until the app resumes")
      return
    }
    startLocationUpdates()
    maybeStartForegroundService()
  }`;

const bootCapableDidRegister = `  override fun didRegister(task: TaskInterface) {
    mTask = task
    // ${marker} / ${bootMarker}: TaskManager restores the registered task after
    // BOOT_COMPLETED and MY_PACKAGE_REPLACED. Android permits this while the
    // activity is foregrounded, or when precise background access is still
    // granted; otherwise defer safely until the activity resumes.
    if (
      shouldUseForegroundService(task.options) &&
      !AppForegroundedSingleton.isForegrounded &&
      !hasBackgroundForegroundServiceAccess()
    ) {
      Log.w(TAG, "Deferring foreground location task until required access is restored")
      return
    }
    startLocationUpdates()
    maybeStartForegroundService()
  }

  private fun hasBackgroundForegroundServiceAccess(): Boolean {
    val taskContext = context ?: return false
    val fineGranted = ContextCompat.checkSelfPermission(
      taskContext,
      Manifest.permission.ACCESS_FINE_LOCATION,
    ) == PackageManager.PERMISSION_GRANTED
    val backgroundGranted =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
        ContextCompat.checkSelfPermission(
          taskContext,
          Manifest.permission.ACCESS_BACKGROUND_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
    return fineGranted && backgroundGranted
  }`;

const originalBackgroundBootGate = `    if (!AppForegroundedSingleton.isForegrounded) {
      Log.w(TAG, "Foreground location task cannot be started while the app is in the background!")
      return
    }`;

const originalExtras = `      extras.putBoolean("killService", serviceOptions.getBoolean("killServiceOnDestroy", false))
      serviceIntent.putExtras(extras)`;
const patchedExtras = `      extras.putBoolean("killService", serviceOptions.getBoolean("killServiceOnDestroy", false))
      extras.putBundle(LocationTaskService.FOREGROUND_SERVICE_OPTIONS_KEY, serviceOptions)
      serviceIntent.putExtras(extras)`;

const originalResume = `  override fun onHostResume() {
    mIsHostPaused = false
    maybeReportDeferredLocations()
  }`;
const patchedResume = `  override fun onHostResume() {
    mIsHostPaused = false
    // Complete a foreground task whose package-update restoration was deferred.
    if (mTask != null && mPendingIntent == null) {
      startLocationUpdates()
    }
    maybeStartForegroundService()
    maybeReportDeferredLocations()
  }`;

const originalStartCommand = `  override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
    val extras = intent.extras
    if (extras != null) {
      mChannelId = extras.getString("appId") + ":" + extras.getString("taskName")
      mKillService = extras.getBoolean("killService", false)
    }
    return START_REDELIVER_INTENT
  }`;
const patchedStartCommand = `  override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
    val extras = intent.extras
    mParentContext = applicationContext
    if (extras != null) {
      mChannelId = extras.getString("appId") + ":" + extras.getString("taskName")
      mKillService = extras.getBoolean("killService", false)
      // ${marker}: Android requires promotion within roughly five seconds of
      // startForegroundService(). Do it synchronously instead of waiting for
      // the asynchronous bindService callback in LocationTaskConsumer.
      extras.getBundle(FOREGROUND_SERVICE_OPTIONS_KEY)?.let { startForeground(it) }
    }
    return START_REDELIVER_INTENT
  }`;

const originalCompanion = `  companion object {
    private var sServiceId = 481756`;
const patchedCompanion = `  companion object {
    const val FOREGROUND_SERVICE_OPTIONS_KEY = "harringtonForegroundServiceOptions"
    // ${marker}
    private var sServiceId = 481756`;

const replaceExactly = (source, original, replacement, label) => {
  if (!source.includes(original)) fail(`could not find expected ${label} source block.`);
  return source.replace(original, replacement);
};

if (!synchronousPatchPresent) {
  consumer = replaceExactly(consumer, originalDidRegister, patchedDidRegister, "didRegister");
  consumer = replaceExactly(consumer, originalExtras, patchedExtras, "service extras");
  consumer = replaceExactly(consumer, originalResume, patchedResume, "onHostResume");
  service = replaceExactly(service, originalStartCommand, patchedStartCommand, "onStartCommand");
  service = replaceExactly(service, originalCompanion, patchedCompanion, "service companion");
}

if (consumer.includes(previousBootMarker)) {
  consumer = consumer.replaceAll(previousBootMarker, bootMarker);
} else if (!consumer.includes(bootMarker)) {
  consumer = replaceExactly(consumer, patchedDidRegister, bootCapableDidRegister, "boot-capable didRegister");
}
if (!consumer.includes(backgroundBootGate)) {
  consumer = replaceExactly(
    consumer,
    originalBackgroundBootGate,
    backgroundBootGate,
    "background boot foreground-service gate",
  );
}
if (!consumer.includes("import android.Manifest")) {
  consumer = consumer.replace("import android.app.PendingIntent", "import android.Manifest\nimport android.app.PendingIntent");
}
if (!consumer.includes("import android.content.pm.PackageManager")) {
  consumer = consumer.replace("import android.content.Intent", "import android.content.Intent\nimport android.content.pm.PackageManager");
}
if (!consumer.includes("import androidx.core.content.ContextCompat")) {
  consumer = consumer.replace("import android.util.Log", "import android.util.Log\nimport androidx.core.content.ContextCompat");
}

fs.writeFileSync(consumerPath, consumer);
fs.writeFileSync(servicePath, service);
console.log("expo-location Android foreground-service patch: applied");
