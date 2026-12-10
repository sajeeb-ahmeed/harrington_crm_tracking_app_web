import assert from "node:assert/strict";
import test from "node:test";

import { leafletMapHandle } from "../app/crm/utils/map-viewport.ts";

test("Leaflet map cleanup cancels deferred layout work and is idempotent", () => {
  const previousWindow = globalThis.window;
  let scheduled = null;
  let clearedTimer = null;
  let invalidations = 0;
  let removals = 0;
  globalThis.window = {
    setTimeout(callback) {
      scheduled = callback;
      return 42;
    },
    clearTimeout(timer) {
      clearedTimer = timer;
    },
  };

  try {
    const handle = leafletMapHandle({
      getCenter: () => ({ lat: 23.81, lng: 90.41 }),
      getZoom: () => 15,
      getContainer: () => ({ isConnected: true }),
      invalidateSize: () => { invalidations += 1; },
      remove: () => { removals += 1; },
    });

    assert.deepEqual(handle.getViewport(), { center: [23.81, 90.41], zoom: 15 });
    handle.remove();
    handle.remove();
    scheduled?.();

    assert.equal(clearedTimer, 42);
    assert.equal(removals, 1);
    assert.equal(invalidations, 0);
    assert.equal(handle.getViewport(), null);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("Leaflet layout correction ignores a detached map container", () => {
  const previousWindow = globalThis.window;
  let scheduled = null;
  let invalidations = 0;
  globalThis.window = {
    setTimeout(callback) {
      scheduled = callback;
      return 7;
    },
    clearTimeout() {},
  };

  try {
    leafletMapHandle({
      getCenter: () => ({ lat: 23.81, lng: 90.41 }),
      getZoom: () => 15,
      getContainer: () => ({ isConnected: false }),
      invalidateSize: () => { invalidations += 1; },
      remove() {},
    });
    scheduled?.();
    assert.equal(invalidations, 0);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("Leaflet cleanup neutralizes pending interaction animations before removal", () => {
  const previousWindow = globalThis.window;
  const clearedTimers = [];
  let wheelDisabled = 0;
  let draggingDisabled = 0;
  let stopped = 0;
  const map = {
    _animatingZoom: true,
    dragging: { disable: () => { draggingDisabled += 1; } },
    getCenter: () => ({ lat: 23.81, lng: 90.41 }),
    getZoom: () => 15,
    invalidateSize() {},
    remove() {},
    scrollWheelZoom: {
      _timer: 99,
      disable: () => { wheelDisabled += 1; },
    },
    stop: () => { stopped += 1; },
  };
  globalThis.window = {
    setTimeout() { return 42; },
    clearTimeout(timer) { clearedTimers.push(timer); },
  };

  try {
    leafletMapHandle(map).remove();
    assert.deepEqual(clearedTimers, [42, 99]);
    assert.equal(wheelDisabled, 1);
    assert.equal(draggingDisabled, 1);
    assert.equal(stopped, 1);
    assert.equal(map._animatingZoom, false);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
