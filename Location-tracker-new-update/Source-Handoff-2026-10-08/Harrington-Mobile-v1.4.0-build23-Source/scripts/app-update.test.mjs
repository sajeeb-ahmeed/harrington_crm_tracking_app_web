import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(native, installed = '1.5.3') {
  const exports = {};
  const code = ts.transpileModule(readFileSync('src/updates/appUpdate.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const create = (init) => {
    let state = init();
    return { getState: () => state, setState: (patch) => { state = { ...state, ...patch }; } };
  };
  const imports = {
    'react-native': { Platform: { OS: 'android' }, NativeModules: { HarringtonAppUpdate: native } },
    zustand: { create },
    '../config/env': { ENV: { APP_VERSION: installed } },
  };
  vm.runInNewContext(code, { exports, require: (name) => imports[name] });
  return exports;
}
const decision = (currentAppVersion, androidApkUrl = 'https://example.com/a.apk') => ({ policy: { currentAppVersion, androidApkUrl } });
const status = { state: 'WAITING', progress: 0, canInstall: true, checkedIn: false, error: null };

test('only a newer version over https is offered', () => {
  const { updateOffer } = load();
  assert.equal(updateOffer(decision('1.5.3')), null);
  assert.equal(updateOffer(decision('1.5.2')), null);
  assert.equal(updateOffer(decision('1.10.0'))?.version, '1.10.0');
  assert.equal(updateOffer(decision('1.6.0', 'http://example.com/a.apk')), null);
  assert.equal(updateOffer(decision('1.6.0', null)), null);
  assert.equal(updateOffer(null), null);
});

test('downloads by itself on Wi-Fi only, and an offline check keeps the offer', async () => {
  const calls = [];
  const app = load({ download: async (...args) => { calls.push(args); return true; }, getStatus: async () => status });
  await app.syncAppUpdate(decision('1.6.0'));
  assert.deepEqual(calls, [['https://example.com/a.apk', '1.6.0', false]]);
  await app.syncAppUpdate(null);
  assert.equal(app.useAppUpdate.getState().offer.version, '1.6.0');
  assert.equal(calls.length, 1);
  await app.downloadUpdate(true);
  assert.equal(calls[1][2], true);
});

test('the phone permission screen opens only when Android needs it', async () => {
  let answer = 'PERMISSION';
  let opened = 0;
  const app = load({ install: async () => answer, openInstallPermission: async () => { opened += 1; return true; }, getStatus: async () => status });
  assert.equal(await app.installUpdate(), 'PERMISSION');
  assert.equal(opened, 1);
  answer = 'CHECKED_IN';
  assert.equal(await app.installUpdate(), 'CHECKED_IN');
  assert.equal(opened, 1);
});

test('an older build without the native updater still gets the offer', async () => {
  const app = load(undefined, '1.5.1');
  assert.equal(app.hasNativeUpdater(), false);
  await app.syncAppUpdate(decision('1.5.4'));
  assert.equal(app.useAppUpdate.getState().offer.version, '1.5.4');
  assert.equal(await app.installUpdate(), 'NOT_READY');
});
