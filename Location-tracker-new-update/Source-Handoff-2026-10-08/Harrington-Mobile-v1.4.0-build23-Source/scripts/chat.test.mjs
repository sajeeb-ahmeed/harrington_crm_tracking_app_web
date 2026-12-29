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
  }, ...globals });
  return exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));

const { ago, applyNewestPage, buildTimeline, dayLabel, mergeMessages } = load('src/chat/timeline.ts');
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const message = (id, senderId, createdAt, extra = {}) => ({ id, conversationId: 'c', senderId, text: id, createdAt, ...extra });

test('newest message comes first, with a time where a silence ends and joined bubbles', () => {
  const rows = buildTimeline([
    message('a', 'x', at(27, 22)), message('b', 'x', at(28, 9)), message('c', 'x', at(28, 9, 3)), message('d', 'y', at(28, 9, 4)), message('e', 'y', at(28, 9, 20)), message('f', 'y', at(28, 9, 50)),
  ], new Date(2026, 11, 28, 12));
  assert.deepEqual(plain(rows.map((row) => [row.message.id, row.stamp?.replace(/\s?\d+:.*$/, '') ?? null, row.first, row.last])), [
    ['f', '', true, true], ['e', null, true, true], ['d', null, true, true], ['c', null, false, true], ['b', 'Today', true, false], ['a', 'Yesterday', true, true],
  ]);
  assert.match(rows.at(-1).stamp, /^Yesterday 10:00/);
  assert.equal(dayLabel(new Date(2026, 11, 24), new Date(2026, 11, 28)), 'Thursday');
  assert.equal(dayLabel(new Date(2025, 11, 24), new Date(2026, 11, 28)), '24 December 2025');
});

test('the chat list says how long ago in one short word', () => {
  const now = new Date(2026, 11, 28, 15, 0).getTime();
  const back = (minutes) => ago(new Date(now - minutes * 60_000).toISOString(), now);
  assert.deepEqual([back(0), back(5), back(125), back(60 * 24 * 3), back(60 * 24 * 15), ago(null)], ['now', '5m', '2h', 'Friday', '13 Dec', '']);
  assert.equal(back(60 * 16), 'Yesterday');
});

test('a message can be forwarded to every chat and to colleagues without one, never listed twice', () => {
  const none = {};
  const { forwardTargets } = load('src/chat/forward.ts', { 'expo-file-system': none, '../api/client': none, '../components/AuthenticatedImage': none, './outbox': none });
  const me = { id: 'me', name: 'Me' }; const arif = { id: 'a', name: 'Arif', designation: 'Field' }; const mim = { id: 'm', name: 'Mim' };
  const chats = [{ id: 'g', type: 'GROUP', name: 'Dhaka', members: [me, arif, mim] }, { id: 'd', type: 'DIRECT', name: '', members: [me, arif] }];
  assert.deepEqual(plain(forwardTargets(chats, [arif, mim], 'me', '')).map((item) => [item.key, item.name, item.note]), [['g', 'Dhaka', '3 members'], ['d', 'Arif', 'Field'], ['m', 'Mim', '']]);
  assert.deepEqual(plain(forwardTargets(chats, [arif, mim], 'me', 'ari')).map((item) => item.key), ['d']);
});

test('a sent message replaces its waiting copy and never shows twice', () => {
  const waiting = message('pending:k1', 'me', at(28, 9), { clientMutationId: 'k1' });
  const other = message('pending:k2', 'me', at(28, 9, 1), { clientMutationId: 'k2' });
  assert.deepEqual(plain(mergeMessages([waiting, other], [message('s1', 'me', at(28, 9), { clientMutationId: 'k1' })])).map((item) => item.id), ['s1', 'pending:k2']);
});

test('the newest page removes deleted messages, keeps older ones and leaves no hole', () => {
  const saved = [1, 2, 3, 4].map((n) => message(`m${n}`, 'x', at(28, n)));
  const page = [message('m3', 'x', at(28, 3)), message('m5', 'x', at(28, 5))];
  assert.deepEqual(plain(applyNewestPage(saved, page, false)).map((item) => item.id), ['m1', 'm2', 'm3', 'm5']);
  const far = [message('m8', 'x', at(28, 8)), message('m9', 'x', at(28, 9))];
  assert.deepEqual(plain(applyNewestPage(saved, far, false)).map((item) => item.id), ['m8', 'm9']);
  // One that arrived live while the page was on its way stays.
  assert.deepEqual(plain(applyNewestPage([...saved, message('m7', 'x', at(28, 7))], page, false)).map((item) => item.id), ['m1', 'm2', 'm3', 'm5', 'm7']);
});

test('a voice message carries its length and shape in its file name', () => {
  const { clock, readVoiceNote, toBars, voiceFilename } = load('src/chat/voiceNote.ts');
  const bars = toBars(Array.from({ length: 333 }, (_, index) => Math.abs(Math.sin(index / 9))));
  assert.equal(bars.length, 40);
  assert.equal(Math.max(...bars), 15);
  const name = voiceFilename(23.4, bars);
  assert.match(name, /^[a-z0-9.-]+$/);
  assert.deepEqual(plain(readVoiceNote(name)), { seconds: 23, bars: plain(bars) });
  assert.equal(readVoiceNote('voice-1735361234567.m4a'), null);
  assert.equal(readVoiceNote('recording-3f.m4a'), null);
  assert.deepEqual(plain(toBars([])), Array(40).fill(0));
  assert.equal(clock(65.2), '1:05');
});

function outboxHarness({ upload, post, account = 'me' }) {
  const timers = [];
  const log = { uploads: [], posts: [], queued: [], problems: [], sent: [], cache: null };
  class ApiError extends Error { constructor(text, status) { super(text); this.status = status; } }
  const file = class { constructor(...parts) { this.uri = parts.join('/'); this.exists = true; } async copy() {} };
  let online;
  let ids = 0;
  const zustand = { create: (make) => { let state = make(); return Object.assign(() => state, { getState: () => state, setState: (next) => { state = { ...state, ...next }; } }); } };
  const outbox = load('src/chat/outbox.ts', {
    'expo-crypto': { randomUUID: () => `id${++ids}` },
    'expo-file-system': { File: file, Paths: { cache: 'cache' } },
    '@react-native-community/netinfo': { __esModule: true, default: { addEventListener: (fn) => { online = () => fn({ isConnected: true, isInternetReachable: true }); } } },
    zustand,
    '../api/client': { ApiError, apiJson: async (_path, init) => { const body = JSON.parse(init.body); log.posts.push(body); return post(body, log.posts.length, ApiError); }, userFacingError: (reason) => reason.message },
    '../api/deadline': { withDeadline: (work) => work },
    '../api/uploads': { uploadNativeFileJson: async (_path, _field, item) => { log.uploads.push(item.uri); return upload(item, log.uploads.length, ApiError); } },
    '../state/store': { useAppStore: { getState: () => ({ account: { id: account }, set() {} }) } },
    '../storage/cache': { readCache: () => null, writeCache: (_key, value) => { log.cache = plain(value); } },
    '../sync/offlineQueue': { OfflineQueue: { enqueue: (item) => log.queued.push(item), count: () => log.queued.length, list: () => [] } },
    '../sync/service': { syncAppMutations: async () => undefined },
    '../tracking/messageSnapshot': { getMessageLocationSnapshot: async () => ({ latitude: 1, longitude: 2 }) },
  }, { setTimeout: (fn) => timers.push(fn) });
  outbox.onMessageSent((item) => log.sent.push(item));
  outbox.onSendProblem((problem) => log.problems.push(problem.message));
  outbox.openOutbox();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const send = (text, files = []) => outbox.sendChatMessage({ conversationId: 'c', senderId: 'me', recipientCount: 1, text, replyToMessageId: null, files });
  return { ...outbox, log, settle, send, goOnline: () => online(), later: () => timers.splice(0).forEach((fn) => fn()) };
}
const saved = (body) => ({ message: { id: `s-${body.clientMutationId}`, clientMutationId: body.clientMutationId, text: body.text } });

test('messages leave in the order they were written and then leave the outbox', async () => {
  const box = outboxHarness({ upload: () => undefined, post: async (body, n) => { if (n === 1) await new Promise((resolve) => setTimeout(resolve, 8)); return saved(body); } });
  box.send('one'); box.send('two');
  assert.equal(box.useOutbox.getState().items.length, 2);
  await box.settle();
  assert.deepEqual(box.log.sent.map((item) => item.text), ['one', 'two']);
  assert.equal(box.useOutbox.getState().items.length, 0);
  assert.equal(box.log.posts[0].locationMode, 'WORK_SESSION_AUTO');
});

test('text without internet moves to the offline queue with the same id', async () => {
  const box = outboxHarness({ upload: () => undefined, post: () => { throw new Error('Network request failed'); } });
  box.send('later');
  await box.settle();
  assert.equal(box.log.queued.length, 1);
  assert.equal(box.log.queued[0].id, box.log.queued[0].body.clientMutationId);
  assert.equal(box.useOutbox.getState().items.length, 0);
});

test('a voice message without internet is kept and goes out by itself, uploaded once', async () => {
  let offline = true;
  const box = outboxHarness({
    upload: () => { if (offline) throw new Error('Network request failed'); return { attachment: { id: 'a1', filename: 'v', mimeType: 'audio/mp4', sizeBytes: 5 } }; },
    post: (body, n, ApiError) => { if (n === 1) throw new ApiError('Busy', 503); return saved(body); },
  });
  box.send('', [{ uri: 'cache/v.m4a', name: 'v.m4a', type: 'audio/mp4' }]);
  await box.settle();
  assert.equal(box.useOutbox.getState().items[0].waiting, true);
  assert.equal(box.outboxMessage(box.useOutbox.getState().items[0]).delivery.state, 'PENDING');
  assert.equal(box.log.cache.length, 1, 'it survives closing the app');
  offline = false; box.goOnline(); await box.settle();
  assert.deepEqual(box.log.uploads.length, 2);
  box.goOnline(); await box.settle();
  assert.equal(box.log.uploads.length, 2, 'the uploaded file is not sent again');
  assert.deepEqual(box.log.posts.map((body) => body.attachmentIds.length), [1, 1]);
  assert.equal(new Set(box.log.posts.map((body) => body.clientMutationId)).size, 1);
  assert.equal(box.useOutbox.getState().items.length, 0);
  assert.equal(box.log.cache.length, 0);
});

test('a voice message kept while the app was opened without internet is not taken for refused', async () => {
  let signedIn = false;
  const box = outboxHarness({
    upload: (_file, _n, ApiError) => { if (!signedIn) throw new ApiError('Sign in again before uploading a file.', 401); return { attachment: { id: 'a1', filename: 'v', mimeType: 'audio/mp4', sizeBytes: 5 } }; },
    post: (body) => saved(body),
  });
  box.send('', [{ uri: 'cache/v.m4a', name: 'v.m4a', type: 'audio/mp4' }]);
  await box.settle();
  assert.equal(box.outboxMessage(box.useOutbox.getState().items[0]).delivery.state, 'PENDING');
  box.goOnline(); await box.settle();
  assert.equal(box.log.problems.length, 1, 'said once, not on every try');
  // No further network change comes, so it is tried again after a while.
  signedIn = true; box.later(); await box.settle();
  assert.equal(box.log.sent.length, 1);
});

test('a refused message stays visible with its reason until it is sent again or deleted', async () => {
  let refuse = true;
  const box = outboxHarness({ upload: () => undefined, post: (body, _n, ApiError) => { if (refuse) throw new ApiError('Check in from Harrington Field first.', 409); return saved(body); } });
  box.send('hello');
  await box.settle();
  const [item] = box.useOutbox.getState().items;
  assert.equal(box.outboxMessage(item).delivery.state, 'FAILED');
  assert.deepEqual(box.log.problems, ['Check in from Harrington Field first.']);
  box.goOnline(); await box.settle();
  assert.equal(box.log.posts.length, 1, 'a refusal is not repeated by itself');
  refuse = false; box.retryChatMessage(item.id); await box.settle();
  assert.equal(box.log.sent.length, 1);
});

test('the number on the Chat tab counts what is unread and leaves out the open chat', async () => {
  let state;
  const store = (initial) => { state = initial(); return Object.assign((pick) => pick(state), { setState: (next) => { state = { ...state, ...(typeof next === 'function' ? next(state) : next) }; } }); };
  const asked = [];
  let answer = { conversations: [] };
  const { setOpenChat, setUnread, useUnreadTotal, watchUnread } = load('src/chat/unread.ts', {
    'react-native': { AppState: { currentState: 'active' } },
    zustand: { create: store },
    '../api/client': { apiJson: async (path) => { asked.push(path); return answer; } },
  });
  const heard = {};
  watchUnread({ on: (event, run) => { heard[event] = run; } }, 'me');
  setUnread([{ id: 'a', unread: 2 }, { id: 'b', unread: 0 }, { id: 'c', unread: 1 }]);
  assert.equal(useUnreadTotal(), 3);
  heard['message:new']({ conversationId: 'b', senderId: 'someone' });
  heard['message:new']({ conversationId: 'b', senderId: 'me' });
  assert.equal(useUnreadTotal(), 4);
  setOpenChat('a');
  assert.equal(useUnreadTotal(), 2);
  heard['message:new']({ conversationId: 'a', senderId: 'someone' });
  setUnread([{ id: 'a', unread: 1 }, { id: 'c', unread: 1 }]);
  assert.equal(useUnreadTotal(), 1);
  setOpenChat(null);
  // After the connection returns the server is asked, but not again and again on a weak signal.
  answer = { conversations: [{ id: 'z', unread: 5 }] };
  heard.connect(); heard.connect();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([asked.length, useUnreadTotal()], [1, 5]);
});
