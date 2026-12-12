// Battery-aware tracking plan.
//
// GPS is the biggest battery cost, the mobile radio the second. The previous
// build kept GPS at the highest priority every 5 s and sent a request after
// every fix, all day, even while an employee sat with a client for hours.
//
// GPS samples on one fixed 10 s request. This module decides, from recent
// fixes and the battery state, how often queued points are uploaded. It is pure (no React Native imports) so it can be
// unit-tested. Every plan keeps the newest server-side position younger than
// the admin's 45-second "delayed" threshold.

export type MotionMode = "MOVING" | "STATIONARY";
export type LocationPriority = "HIGH" | "BALANCED";

export type PowerPlan = {
  key: string;
  motion: MotionMode;
  priority: LocationPriority;
  sampleMs: number;
  uploadMs: number;
  reason: string;
};

export type BatteryState = {
  levelPercent: number | null;
  powerSaveMode: boolean;
};

export type Fix = {
  latitude: number;
  longitude: number;
  accuracy: number;
  speed: number | null;
  timestamp: number;
};

export const POWER = {
  // One fixed GPS request (never re-registered at runtime).
  SAMPLE_MS: 10_000,
  MOVING_UPLOAD_MS: 20_000,
  // Still, or battery low / power saver on: send every ~30 s (each stationary
  // fix arrives every 10 s, so the server's newest position stays <= ~35 s old).
  SLOW_UPLOAD_MS: 30_000,
  LOW_BATTERY_PERCENT: 20,
  // Enter stationary after this long within the radius below.
  STATIONARY_AFTER_MS: 3 * 60_000,
  STATIONARY_RADIUS_M: 35,
  // Leave stationary when a fix is this far from the anchor...
  EXIT_RADIUS_M: 80,
  // ...on two consecutive fixes, or at once beyond this:
  EXIT_IMMEDIATE_M: 250,
  MOVING_SPEED_MPS: 2,
  // An accurate GPS fix beyond EXIT_RADIUS_M is trusted at once.
  TRUSTED_FIX_ACCURACY_M: 20,
} as const;

export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const rad = (v: number) => (v * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Tracks whether the employee is moving. Feed every fix in time order.
 * Stationary is entered only after several minutes inside a small radius, and
 * left as soon as a fix clearly shows movement, so routes keep full detail
 * while walking or driving.
 */
export class MotionDetector {
  mode: MotionMode = "MOVING";
  private anchor: Fix | null = null;
  private anchorSince = 0;
  private farStreak = 0;

  reset() {
    this.mode = "MOVING";
    this.anchor = null;
    this.anchorSince = 0;
    this.farStreak = 0;
  }

  /** Returns true when the mode changed. */
  observe(fix: Fix): boolean {
    if (!Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return false;
    const accuracy = Math.max(0, Number.isFinite(fix.accuracy) ? fix.accuracy : 0);
    const fast = fix.speed != null && fix.speed > POWER.MOVING_SPEED_MPS;

    if (!this.anchor) {
      this.anchor = fix;
      this.anchorSince = fix.timestamp;
      return false;
    }
    const moved = distanceMeters(this.anchor, fix);

    if (this.mode === "MOVING") {
      // A very inaccurate fix proves nothing either way.
      if (accuracy > 100) return false;
      const radius = Math.max(POWER.STATIONARY_RADIUS_M, accuracy * 1.5);
      if (fast || moved > radius) {
        this.anchor = fix;
        this.anchorSince = fix.timestamp;
        return false;
      }
      if (fix.timestamp - this.anchorSince >= POWER.STATIONARY_AFTER_MS) {
        this.mode = "STATIONARY";
        this.farStreak = 0;
        return true;
      }
      return false;
    }

    // STATIONARY
    const exitRadius = Math.max(POWER.EXIT_RADIUS_M, accuracy * 2);
    if (fast || moved > POWER.EXIT_IMMEDIATE_M + accuracy) {
      return this.leaveStationary(fix);
    }
    // An accurate GPS fix (e.g. the periodic stationary probe) is trusted at once.
    if (accuracy <= POWER.TRUSTED_FIX_ACCURACY_M && moved > POWER.EXIT_RADIUS_M) {
      return this.leaveStationary(fix);
    }
    if (moved > exitRadius) {
      this.farStreak += 1;
      if (this.farStreak >= 2) return this.leaveStationary(fix);
      return false;
    }
    this.farStreak = 0;
    return false;
  }

  private leaveStationary(fix: Fix) {
    this.mode = "MOVING";
    this.anchor = fix;
    this.anchorSince = fix.timestamp;
    this.farStreak = 0;
    return true;
  }
}

export function selectPowerPlan(motion: MotionMode, battery: BatteryState): PowerPlan {
  const level = battery.levelPercent != null && battery.levelPercent >= 0 ? battery.levelPercent : null;
  const low = battery.powerSaveMode || (level != null && level <= POWER.LOW_BATTERY_PERCENT);

  // The location request itself never changes at runtime: one fixed GPS request
  // every 10 s. Re-registering a running request (to change accuracy or
  // interval) stalled Android's background location delivery in testing, so
  // battery is saved only by pacing uploads (each one wakes the mobile radio).
  if (motion === "STATIONARY" || low) {
    return {
      key: low ? "low-battery" : "stationary",
      motion,
      priority: "HIGH",
      sampleMs: POWER.SAMPLE_MS,
      uploadMs: POWER.SLOW_UPLOAD_MS,
      reason: low ? "battery_low" : "stationary",
    };
  }
  return {
    key: "moving",
    motion,
    priority: "HIGH",
    sampleMs: POWER.SAMPLE_MS,
    uploadMs: POWER.MOVING_UPLOAD_MS,
    reason: "moving",
  };
}

/** Whether queued points should be sent now. */
export function uploadDue(input: {
  now: number;
  lastUploadAt: number;
  plan: PowerPlan;
  queued: number;
  force?: boolean;
}) {
  if (input.force) return true;
  if (input.queued <= 0) return false;
  // A backlog (offline period) drains immediately.
  if (input.queued >= 20) return true;
  return input.now - input.lastUploadAt >= input.plan.uploadMs;
}
