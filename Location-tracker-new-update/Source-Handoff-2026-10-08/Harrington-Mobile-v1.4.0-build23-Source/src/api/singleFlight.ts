/**
 * Shares one running operation between callers, but never for longer than
 * `maxAgeMs`. A native call that does not return would otherwise block every
 * later attempt until the app is restarted. The age is read from the clock:
 * timers do not run while the app is in the background.
 */
export function singleFlight<T>(maxAgeMs: number, now: () => number = Date.now) {
  let current: { promise: Promise<T>; startedAt: number } | null = null;
  return (start: () => Promise<T>): Promise<T> => {
    const age = current ? now() - current.startedAt : 0;
    if (current && age >= 0 && age < maxAgeMs) return current.promise;
    const entry = { promise: null as unknown as Promise<T>, startedAt: now() };
    entry.promise = start().finally(() => { if (current === entry) current = null; });
    current = entry;
    return entry.promise;
  };
}
