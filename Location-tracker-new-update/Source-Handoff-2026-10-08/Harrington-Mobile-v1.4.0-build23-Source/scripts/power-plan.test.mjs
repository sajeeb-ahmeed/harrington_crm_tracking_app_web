import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => { throw new Error(`unexpected import ${name}`); } });
  return exports;
}

const { MotionDetector, selectPowerPlan, uploadDue, POWER } = load('src/tracking/powerPlan.ts');
const BASE = { latitude: 23.7900, longitude: 90.4000 };
// ~1 m of latitude
const M = 1 / 111_320;
const fix = (t, northMeters = 0, extra = {}) => ({ latitude: BASE.latitude + northMeters * M, longitude: BASE.longitude, accuracy: 10, speed: 0, timestamp: t * 1000, ...extra });

test('walking never enters stationary mode', () => {
  const d = new MotionDetector();
  for (let s = 0; s <= 1800; s += 10) d.observe(fix(s, s * 1.4, { speed: 1.4 }));
  assert.equal(d.mode, 'MOVING');
});

test('sitting with a client enters stationary after 3 minutes, not before', () => {
  const d = new MotionDetector();
  let changedAt = null;
  for (let s = 0; s <= 400; s += 10) {
    const jitter = (s % 30) - 15; // +-15 m GPS jitter
    if (d.observe(fix(s, jitter)) && changedAt === null) changedAt = s;
  }
  assert.equal(d.mode, 'STATIONARY');
  assert.ok(changedAt >= 180 && changedAt <= 200, `changed at ${changedAt}s`);
});

test('one jittery Wi-Fi fix does not leave stationary; two far fixes do', () => {
  const d = new MotionDetector();
  for (let s = 0; s <= 200; s += 10) d.observe(fix(s, 0));
  assert.equal(d.mode, 'STATIONARY');
  assert.equal(d.observe(fix(230, 120, { accuracy: 40 })), false, 'single 120 m jump ignored');
  assert.equal(d.observe(fix(260, 5, { accuracy: 40 })), false);
  assert.equal(d.mode, 'STATIONARY');
  d.observe(fix(290, 150, { accuracy: 30 }));
  assert.equal(d.observe(fix(320, 170, { accuracy: 30 })), true);
  assert.equal(d.mode, 'MOVING');
});

test('driving away leaves stationary immediately', () => {
  const d = new MotionDetector();
  for (let s = 0; s <= 200; s += 10) d.observe(fix(s, 0));
  assert.equal(d.observe(fix(230, 400, { accuracy: 30 })), true);
  assert.equal(d.mode, 'MOVING');
  const d2 = new MotionDetector();
  for (let s = 0; s <= 200; s += 10) d2.observe(fix(s, 0));
  assert.equal(d2.observe(fix(230, 20, { speed: 8 })), true, 'speed alone');
});

test('inaccurate fixes cannot fake stillness', () => {
  const d = new MotionDetector();
  for (let s = 0; s <= 600; s += 10) d.observe(fix(s, s, { accuracy: 500 }));
  assert.equal(d.mode, 'MOVING');
});

test('plans: one fixed 10 s GPS request; only the upload pace changes', () => {
  for (const motion of ['MOVING', 'STATIONARY']) for (const levelPercent of [90, 15, 5, null]) for (const powerSaveMode of [false, true]) {
    const p = selectPowerPlan(motion, { levelPercent, powerSaveMode });
    assert.equal(p.priority, 'HIGH');
    assert.equal(p.sampleMs, 10_000, 'the location request never changes at runtime');
  }
  assert.equal(selectPowerPlan('MOVING', { levelPercent: 80, powerSaveMode: false }).uploadMs, 20_000);
  assert.equal(selectPowerPlan('STATIONARY', { levelPercent: 80, powerSaveMode: false }).uploadMs, 30_000);
  assert.equal(selectPowerPlan('MOVING', { levelPercent: 15, powerSaveMode: false }).uploadMs, 30_000);
  assert.equal(selectPowerPlan('MOVING', { levelPercent: 60, powerSaveMode: true }).key, 'low-battery');
  assert.equal(selectPowerPlan('MOVING', { levelPercent: null, powerSaveMode: false }).key, 'moving');
});

test('every plan keeps the admin map under the 45 s "delayed" threshold', () => {
  for (const motion of ['MOVING', 'STATIONARY']) {
    for (const levelPercent of [90, 15, 5, null]) {
      const p = selectPowerPlan(motion, { levelPercent, powerSaveMode: false });
      // Uploads are triggered by an arriving fix, so the server's newest point is
      // at most "upload interval rounded up to the next fix" old, plus network.
      const worst = Math.ceil(p.uploadMs / p.sampleMs) * p.sampleMs + 5_000;
      assert.ok(worst / 1000 <= 45, `${p.key} worst ${worst / 1000}s`);
    }
  }
});

test('uploads are throttled, but a backlog or a forced send goes at once', () => {
  const plan = selectPowerPlan('MOVING', { levelPercent: 80, powerSaveMode: false });
  assert.equal(uploadDue({ now: Date.now(), lastUploadAt: 0, plan, queued: 1 }), true, 'first fix after check-in goes at once');
  assert.equal(uploadDue({ now: 25_000, lastUploadAt: 10_000, plan, queued: 2 }), false);
  assert.equal(uploadDue({ now: 31_000, lastUploadAt: 10_000, plan, queued: 2 }), true);
  assert.equal(uploadDue({ now: 11_000, lastUploadAt: 10_000, plan, queued: 25 }), true, 'backlog drains');
  assert.equal(uploadDue({ now: 11_000, lastUploadAt: 10_000, plan, queued: 1, force: true }), true);
  assert.equal(uploadDue({ now: 99_000, lastUploadAt: 0, plan, queued: 0 }), false, 'nothing to send');
});

test('an accurate GPS probe beyond 80 m leaves stationary at once', () => {
  const d = new MotionDetector();
  for (let s = 0; s <= 200; s += 10) d.observe(fix(s, 0));
  assert.equal(d.mode, 'STATIONARY');
  assert.equal(d.observe(fix(330, 60, { accuracy: 8 })), false, '60 m: still here');
  assert.equal(d.observe(fix(450, 95, { accuracy: 8 })), true, '95 m with GPS accuracy: walking');
  assert.equal(d.mode, 'MOVING');
});
