import { playLoop } from "./loopingSound";

let stop: (() => void) | null = null;

/** The "ring-ring" the caller hears until the other phone answers. */
export function startRingback(): void {
  stopRingback();
  stop = playLoop({ volume: 1 });
}

export function stopRingback(): void {
  stop?.();
  stop = null;
}
