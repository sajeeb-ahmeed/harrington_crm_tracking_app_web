import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => {
    if (!(name in imports)) throw new Error(`Missing test dependency: ${name}`);
    return imports[name];
  }, setTimeout, clearTimeout, AbortController, ...globals });
  return exports;
}

const foreground = { 'react-native': { AppState: { currentState: 'active' } } };
const background = { 'react-native': { AppState: { currentState: 'background' } } };

test('network recovery triggers once on reconnect/handover and respects logout', async () => {
  let listener;
  let allowed = true;
  let calls = 0;
  let unsubscribed = false;
  const { subscribeNetworkRecovery } = load('src/tracking/networkRecovery.ts', {
    '@react-native-community/netinfo': { addEventListener: (fn) => { listener = fn; return () => { unsubscribed = true; }; } },
  });
  const stop = subscribeNetworkRecovery(() => allowed, async () => { calls++; });
  listener({ type: 'wifi', isConnected: true, isInternetReachable: true });
  listener({ type: 'wifi', isConnected: true, isInternetReachable: true });
  listener({ type: 'wifi', isConnected: false });
  listener({ type: 'wifi', isConnected: true, isInternetReachable: false });
  listener({ type: 'wifi', isConnected: true, isInternetReachable: true });
  listener({ type: 'cellular', isConnected: true });
  assert.equal(calls, 3);
  allowed = false;
  listener({ type: 'wifi', isConnected: true });
  assert.equal(calls, 3);
  stop();
  allowed = true;
  listener({ type: 'cellular', isConnected: true });
  assert.equal(calls, 3);
  assert.equal(unsubscribed, true);
});

test('GPS deadline releases recovery and safely consumes a late rejection', async () => {
  const { withDeadline } = load('src/api/deadline.ts');
  let fail;
  const pending = new Promise((_, reject) => { fail = reject; });
  await assert.rejects(withDeadline(pending, 5, 'GPS deadline'), /GPS deadline/);
  fail(new Error('late native failure'));
  assert.equal(await withDeadline(Promise.resolve('ok'), 100, 'deadline'), 'ok');
});

function callSocketHarness({ token = 'first', fresh = true, onRefresh = async () => true } = {}) {
  const state = { token, fresh, created: 0, connects: 0, disconnects: 0, refreshes: 0, listeners: {}, timers: [], options: null };
  const socket = {
    connected: false,
    active: false,
    on(event, listener) { (state.listeners[event] ||= []).push(listener); },
    disconnect() { state.disconnects++; this.connected = false; this.active = false; },
    connect() { state.connects++; this.active = true; },
  };
  const realtime = load('src/chat/realtime.ts', {
    'socket.io-client': { io: (_url, options) => { state.created++; state.options = options; return socket; } },
    '../api/auth': { refresh: async () => { state.refreshes++; return onRefresh(state); } },
    '../auth/session': { Session: { getAccess: () => state.token, isFresh: () => state.fresh, getRefresh: async () => 'refresh' } },
    '../config/env': { ENV: { BASE_URL: 'https://example.test', SOCKET_PATH: '/socket.io' } },
    './presence': { watchPresence() {} },
    './unread': { watchUnread() {} },
    '../state/store': { useAppStore: { getState: () => ({ account: { id: 'qa' } }) } },
  }, { setTimeout: (run) => { state.timers.push(run); return state.timers.length; }, clearTimeout() {} });
  const handshake = () => new Promise((resolve) => state.options.auth(resolve));
  return { ...realtime, socket, state, handshake };
}

test('token rotation keeps the shared connection of a call in progress', async () => {
  const { acquireChatSocket, releaseChatSocket, socket, state, handshake } = callSocketHarness();
  const calling = acquireChatSocket();
  assert.equal((await handshake()).token, 'first');
  socket.connected = true;
  state.token = 'rotated';
  const chat = acquireChatSocket();
  assert.equal(chat, calling);
  assert.equal(state.created, 1);
  assert.equal(state.disconnects, 0);
  assert.equal((await handshake()).token, 'rotated');
  releaseChatSocket();
  assert.equal(socket.connected, true);
  releaseChatSocket();
  assert.equal(state.disconnects, 1);
});

test('calls connect after an ordinary app start, when no access token is in memory yet', async () => {
  const { acquireChatSocket, state, handshake } = callSocketHarness({
    token: null,
    fresh: false,
    onRefresh: async (current) => { current.token = 'from-refresh'; current.fresh = true; return true; },
  });
  acquireChatSocket();
  assert.equal((await handshake()).token, 'from-refresh');
  assert.equal(state.refreshes, 1);
});

test('a second screen does not open the same live connection twice', () => {
  const { acquireChatSocket, state } = callSocketHarness();
  acquireChatSocket();
  acquireChatSocket();
  assert.equal(state.connects, 1);
});

test('a refused live connection is tried again, also when the first refresh fails', async () => {
  const { acquireChatSocket, socket, state } = callSocketHarness({ onRefresh: async () => false });
  acquireChatSocket();
  for (let attempt = 1; attempt <= 3; attempt++) {
    socket.active = false;
    state.listeners.connect_error.forEach((listener) => listener(new Error('auth')));
    assert.equal(state.timers.length, attempt);
    state.timers.at(-1)();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(state.connects, attempt + 1);
  }
});

test('sign-in network notice does not falsely refer to attendance or offline saves', () => {
  const network = load('src/api/network.ts', foreground, { Error });
  const { userFacingError } = load('src/api/client.ts', {
    '../auth/session': {}, '../config/env': {}, './auth': {}, './network': network, './clock': { observeServerDate() {} },
    '../telemetry/performance': {},
  }, { Error });
  const message = userFacingError(new Error('Network request failed'), 'Sign-in failed', 'sign-in');
  assert.match(message, /sign in/i);
  assert.doesNotMatch(message, /check in|saved offline/i);
});

test('Android connection drops are friendly messages and retried, never raw Java errors', async () => {
  const network = load('src/api/network.ts', foreground, { Error });
  const { userFacingError } = load('src/api/client.ts', {
    '../auth/session': {}, '../config/env': {}, './auth': {}, './network': network, './clock': { observeServerDate() {} },
    '../telemetry/performance': {},
  }, { Error });
  for (const raw of [
    'fetch failed: java.io.IOException: unexpected end of stream on http://example/...',
    'java.net.SocketTimeoutException: timeout',
    'Software caused connection abort',
    'java.net.SocketException: Broken pipe',
  ]) {
    const message = userFacingError(new Error(raw), 'Check-in failed', 'check-in');
    assert.doesNotMatch(message, /java|exception|stream/i, raw);
    assert.match(message, /internet connection/i, raw);
  }
  let calls = 0;
  const retrying = load('src/api/network.ts', foreground, {
    fetch: async () => { calls += 1; if (calls < 3) throw new Error('fetch failed: java.io.IOException: unexpected end of stream'); return new Response('{}'); },
  });
  const result = await retrying.fetchWithDnsRecovery('https://example.test', { method: 'POST', body: '{}' }, { retryTransient: true, retryDelaysMs: [0, 0, 0] });
  assert.equal(result.status, 200);
  assert.equal(calls, 3);
});

test('gateway failures retry even when delay values repeat', async () => {
  let calls = 0;
  const { fetchWithDnsRecovery } = load('src/api/network.ts', foreground, {
    fetch: async () => new Response('{}', { status: ++calls < 3 ? 503 : 200 }),
  });
  const result = await fetchWithDnsRecovery('https://example.test', {}, { retryTransient: true, retryDelaysMs: [0, 0, 0] });
  assert.equal(result.status, 200);
  assert.equal(calls, 3);
});

for (const message of ['fetch failed: Fetch request has been canceled', 'stream was reset: REFUSED_STREAM', 'java.io.IOException: Required SETTINGS preface not received']) {
  test(`native transport recovery: ${message}`, async () => {
    let calls = 0;
    const { fetchWithDnsRecovery } = load('src/api/network.ts', foreground, {
      fetch: async () => { if (++calls === 1) throw new Error(message); return new Response('{}'); },
    });
    assert.equal((await fetchWithDnsRecovery('https://example.test', {}, { retryTransient: true, retryDelaysMs: [0, 0] })).status, 200);
    assert.equal(calls, 2);
  });
}

test('stalled native upload aborts and returns control without replaying upload', async () => {
  let aborted = false;
  let attempts = 0;
  const { withDeadline } = load('src/api/deadline.ts');
  const { uploadNativeFileJson } = load('src/api/uploads.ts', {
    'expo-image-manipulator': {},
    'expo-file-system': { UploadType: { MULTIPART: 1 }, File: class {
      upload(url, options) { attempts++; return new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
      }); }
    } },
    '../auth/session': { Session: { isFresh: () => true, getAccess: () => 'test' } },
    '../config/env': { ENV: { BASE_URL: 'https://example.test', BUILD_NUMBER: 23 } },
    './auth': {}, './client': { ApiError: Error },
    './deadline': { withDeadline: (promise, ms, message) => withDeadline(promise, 5, message) },
  });
  await assert.rejects(uploadNativeFileJson('/api/photos', 'photo', { uri: 'file://qa.jpg', type: 'image/jpeg' }), /timed out/);
  assert.equal(attempts, 1);
  assert.equal(aborted, true);
});

for (const status of [401, 403, 409, 429]) {
  test(`HTTP ${status} is returned without retry amplification`, async () => {
    let calls = 0;
    const { fetchWithDnsRecovery } = load('src/api/network.ts', foreground, {
      fetch: async () => { calls++; return new Response('{}', { status }); },
    });
    assert.equal((await fetchWithDnsRecovery('https://example.test', {}, { retryTransient: true, retryDelaysMs: [0, 0] })).status, status);
    assert.equal(calls, 1);
  });
}

test('caller cancellation aborts the in-flight request without retrying', async () => {
  let calls = 0;
  const controller = new AbortController();
  const { fetchWithDnsRecovery } = load('src/api/network.ts', foreground, {
    fetch: (_, init) => new Promise((resolve, reject) => {
      calls++;
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      controller.abort();
    }),
  });
  await assert.rejects(fetchWithDnsRecovery('https://example.test', { signal: controller.signal }, { retryTransient: true }), /cancelled/);
  assert.equal(calls, 1);
});

test('connection failures recover with the identical idempotent request body', async () => {
  const bodies = [];
  const { fetchWithDnsRecovery } = load('src/api/network.ts', foreground, {
    fetch: async (_, init) => {
      bodies.push(init.body);
      if (bodies.length === 1) throw new Error('Network request failed');
      return new Response('{}');
    },
  });
  await fetchWithDnsRecovery('https://example.test', { method: 'POST', body: '{"idempotencyKey":"same"}' }, { retryTransient: true, retryDelaysMs: [0, 0] });
  assert.deepEqual(bodies, ['{"idempotencyKey":"same"}', '{"idempotencyKey":"same"}']);
});

for (const reply of [null, {}, { attendance: { id: 'other', status: 'CLOSED' } }, { attendance: { id: 'session', status: 'OPEN' } }, { attendance: { id: 'session', status: 'CLOSED' } }, { attendance: null, alreadyCheckedOut: true }, { attendance: { id: 'other', status: 'CLOSED' }, alreadyCheckedOut: true }]) {
  test(`checkout queue acknowledgement: ${JSON.stringify(reply)}`, async () => {
    let deleted = false;
    let uploads = 0;
    let requests = 0;
    let scheduled = false;
    const { syncPendingCheckout } = load('src/tracking/attendanceSync.ts', {
      '../api/client': { api: async () => { requests++; return new Response(JSON.stringify(reply)); } },
      '../auth/session': { Session: { getAccount: async () => ({ id: 'employee' }) } },
      './queue': { Queue: {
        getPendingCheckout: () => ({ id: 'key', attendanceSessionId: 'session', trackingSessionId: 'track' }),
        deletePendingCheckout: () => { deleted = true; },
        count: () => 10000,
        historicalRecoveries: () => [],
        scheduleHistoricalRecovery: () => { scheduled = true; },
        deleteTrackingSession: () => 0,
        logCompliance: () => undefined,
        finishHistoricalRecovery: () => undefined,
      } },
      './uploader': { flush: async () => { uploads++; } },
    });
    const first = syncPendingCheckout();
    const second = syncPendingCheckout();
    assert.equal(first, second);
    await first;
    assert.equal(requests, 1);
    const valid = (reply?.attendance?.id === 'session' && reply.attendance.status === 'CLOSED')
      || (reply?.alreadyCheckedOut === true && !reply.attendance);
    assert.equal(deleted, valid);
    assert.equal(scheduled, valid);
  });
}

test('OTA downloads but does not reload during authenticated work', async () => {
  let reloads = 0;
  let downloads = 0;
  const { applyAvailableUpdate } = load('src/updates/automaticUpdates.ts', {
    'expo-updates': { isEnabled: true, checkForUpdateAsync: async () => ({ isAvailable: true }),
      fetchUpdateAsync: async () => { downloads++; return { isNew: true }; },
      reloadAsync: async () => { reloads++; } },
    '../state/store': { useAppStore: { getState: () => ({ authenticated: true, bootstrapped: true }) } },
    'react-native': { AppState: { currentState: 'active' } },
  }, { __DEV__: false });
  await applyAvailableUpdate({ force: true });
  assert.equal(downloads, 1);
  assert.equal(reloads, 0);
});

// The update screen must disappear even when Android's JavaScript timers are
// frozen and the update service never answers.
test('update screen never stays up when timers are frozen and the check never answers', async () => {
  let now = 1_000_000;
  const RealDate = Date;
  const FakeDate = class extends RealDate { static now() { return now; } };
  const updater = load('src/updates/automaticUpdates.ts', {
    'expo-updates': { isEnabled: true, checkForUpdateAsync: () => new Promise(() => {}),
      fetchUpdateAsync: async () => ({ isNew: false }), reloadAsync: async () => {} },
    '../state/store': { useAppStore: { getState: () => ({}) } },
    'react-native': { AppState: { currentState: 'active' } },
  }, { __DEV__: false, Date: FakeDate, setTimeout: () => 0, clearTimeout: () => undefined });
  void updater.runVisibleUpdate();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updater.getVisibleUpdatePhase(), 'checking');
  now += 8_001;
  assert.equal(updater.getVisibleUpdatePhase(), 'idle');
  // "Continue" hides it at once, with no timer involved.
  now += 200_000;
  void updater.runVisibleUpdate();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updater.getVisibleUpdatePhase(), 'checking');
  updater.dismissVisibleUpdate();
  assert.equal(updater.getVisibleUpdatePhase(), 'idle');
});

// Android freezes JavaScript timers in the background, so a pause never ends.
const frozenTimers = { setTimeout: () => 0, clearTimeout: () => undefined };
const settled = (promise) => Promise.race([
  promise.then((value) => ({ value }), (error) => ({ error })),
  new Promise((resolve) => { setTimeout(() => resolve('STUCK'), 200); }),
]);

test('a signal drop in the background fails at once instead of waiting for a frozen timer', async () => {
  for (const [options, message] of [
    [{}, 'fetch failed: java.net.UnknownHostException: Unable to resolve host "marketing.harrington.international"'],
    [{ retryTransient: true }, 'fetch failed: java.net.SocketException: Software caused connection abort'],
  ]) {
    let calls = 0;
    const { fetchWithDnsRecovery } = load('src/api/network.ts', background, { ...frozenTimers, fetch: async () => { calls += 1; throw new Error(message); } });
    const result = await settled(fetchWithDnsRecovery('https://example.test', {}, options));
    assert.notEqual(result, 'STUCK');
    assert.match(result.error.message, /fetch failed/);
    assert.equal(calls, 1);
  }
});

test('a busy server in the background gives its answer instead of an empty error', async () => {
  const { fetchWithDnsRecovery } = load('src/api/network.ts', background, { ...frozenTimers, fetch: async () => new Response('{}', { status: 503 }) });
  const result = await settled(fetchWithDnsRecovery('https://example.test', {}, { retryTransient: true }));
  assert.equal(result.value.status, 503);
});

test('an operation that never returns is replaced after its time limit', async () => {
  let clock = 0;
  let starts = 0;
  const { singleFlight } = load('src/api/singleFlight.ts');
  const flight = singleFlight(180_000, () => clock);
  const stuck = flight(() => { starts += 1; return new Promise(() => undefined); });
  clock = 60_000;
  assert.equal(flight(() => { starts += 1; return Promise.resolve(); }), stuck);
  clock = 181_000;
  await flight(async () => { starts += 1; });
  assert.equal(starts, 2);
  // Finished work is not reused.
  await flight(async () => { starts += 1; });
  assert.equal(starts, 3);
});
