// Many field handsets run with a manually set or drifting clock. Location
// samples stamped with that clock were rejected by the server (outside the
// accepted window), so tracking silently failed only on those phones. The
// server's HTTP Date header gives a cheap estimate of the offset.

let serverOffsetMs = 0;
let observedAt = 0;
const SIGNIFICANT_SKEW_MS = 2 * 60_000;

export function observeServerDate(header: string | null | undefined) {
  if (!header) return;
  const serverMs = Date.parse(header);
  if (!Number.isFinite(serverMs)) return;
  // The Date header has one-second resolution; ignore sub-skew noise.
  const offset = serverMs - Date.now();
  serverOffsetMs = Math.abs(offset) < 5_000 ? 0 : offset;
  observedAt = Date.now();
}

export function serverClockOffsetMs() {
  return serverOffsetMs;
}

/**
 * Corrects a timestamp that was produced by the device clock. GNSS-derived
 * timestamps (already close to real time even when the device clock is wrong)
 * are left unchanged.
 */
export function correctDeviceTimestamp(timestampMs: number) {
  if (!Number.isFinite(timestampMs)) return Date.now() + serverOffsetMs;
  if (!observedAt || Math.abs(serverOffsetMs) < SIGNIFICANT_SKEW_MS) return timestampMs;
  const deviceNow = Date.now();
  const serverNow = deviceNow + serverOffsetMs;
  // A sample stamped by the device clock is closer to the device's "now"; a
  // GNSS-stamped sample is closer to the real (server) time.
  const deviceClockBased = Math.abs(timestampMs - deviceNow) < Math.abs(timestampMs - serverNow);
  return deviceClockBased ? timestampMs + serverOffsetMs : timestampMs;
}

/** Best estimate of the current server time, for counters shown to the employee. */
export function serverNow() {
  return Date.now() + serverOffsetMs;
}
