import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function setup({ store = {}, runtime = { trackingSessionId: 'track-1', policyTracking: true }, cache = {} } = {}) {
  const state = { account: null, workingSummaryGeneratedAt: null, todaySessions: [], ...store };
  const exports = {};
  const imports = {
    '../state/store': { useAppStore: { getState: () => state } },
    '../storage/cache': {
      readCache: (key) => { if (cache.broken) throw new Error('database closed'); return cache[key] ?? null; },
      writeCache: (key, value) => { cache[key] = JSON.parse(JSON.stringify(value)); },
    },
    './queue': { Queue: { getRuntime: () => runtime } },
  };
  const code = ts.transpileModule(readFileSync('src/tracking/workSessionSnapshot.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => imports[name] });
  return { ...exports, cache, runtime };
}

const checkedInAt = new Date(Date.now() - 1_000).toISOString();
const checkedIn = {
  account: { id: 'emp-1' }, attendanceCheckedIn: true, attendanceSessionId: 'att-1', attendanceDeviceId: 'phone-1',
  checkedInAt, trackingSession: { id: 'track-1', status: 'ACTIVE' }, todayWorkingSeconds: 1, workingSummaryGeneratedAt: new Date().toISOString(),
};

test('opening the app without internet shows the checked-in session again', () => {
  const { cache, rememberWorkSession } = setup({ store: checkedIn });
  rememberWorkSession();
  const restored = setup({ cache }).restoredWorkSession('emp-1');
  assert.equal(restored.attendanceCheckedIn, true);
  assert.equal(restored.attendanceSessionId, 'att-1');
  assert.equal(restored.trackingSession.id, 'track-1');
  assert.equal(restored.policyTracking, true);
});

test('a saved session is never shown after check-out, for another employee, or over newer state', () => {
  const { cache, rememberWorkSession } = setup({ store: checkedIn });
  rememberWorkSession();
  const none = (options, account = 'emp-1') => assert.equal(Object.keys(setup({ cache, ...options }).restoredWorkSession(account)).length, 0);
  none({ runtime: { trackingSessionId: null, policyTracking: false } });
  none({ runtime: { trackingSessionId: 'track-2', policyTracking: true } });
  none({}, 'emp-2');
  none({ store: { workingSummaryGeneratedAt: checkedInAt } });
  none({ cache: { broken: true } });
  none({ cache: {} });
});

test('a saved session ends with the Bangladesh workday', () => {
  const { snapshotIsCurrent } = setup();
  const snapshot = { accountId: 'emp-1', attendanceSessionId: 'att-1', trackingSession: { id: 'track-1' }, checkedInAt: '2026-12-24T03:00:00.000Z' };
  assert.equal(snapshotIsCurrent(snapshot, 'emp-1', 'track-1', Date.parse('2026-12-24T17:58:00.000Z')), true);
  assert.equal(snapshotIsCurrent(snapshot, 'emp-1', 'track-1', Date.parse('2026-12-24T18:01:00.000Z')), false);
});

test('right after check-in the clock starts at the check-in, not at an older summary', () => {
  const { cache, rememberWorkSession } = setup({ store: { ...checkedIn, workingSummaryGeneratedAt: '2026-01-01T00:00:00.000Z' } });
  rememberWorkSession();
  assert.equal(cache['work-session-v1'].workingSummaryGeneratedAt, checkedInAt);
});
