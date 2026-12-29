import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, imports = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => imports[name] });
  return exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const { MODES, TONES, readChoice, themeFor, themeOf } = load('src/theme/palette.ts');
const { currentQuarter, hoursAndMinutes, lengthOf, spanOf, workedQuarters } = load('src/components/workday.ts');

const channel = (value) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const light = (hex) => [1, 3, 5].map((at) => channel(parseInt(hex.slice(at, at + 2), 16) / 255)).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (one, two) => { const [high, low] = [light(one), light(two)].sort((a, b) => b - a); return (high + 0.05) / (low + 0.05); };

test('text can be read in both looks and all four colours', () => {
  assert.equal(TONES.length * 2, 8);
  for (const dark of [false, true]) for (const { tone } of TONES) {
    const c = themeOf(dark, tone);
    for (const [text, ground] of [[c.text, c.bg], [c.text, c.surface], [c.muted, c.bg], [c.muted, c.surface], [c.muted, c.raised], [c.ink, c.bg], [c.ink, c.surface], [c.ink, c.tint], [c.onFill, c.fill], [c.danger, c.bg], [c.danger, c.surface], [c.onFill, c.end], [c.onFill, c.answer], [c.bg, c.text]]) {
      assert.ok(contrast(text, ground) >= 4.5, `${dark ? 'dark' : 'light'} ${tone}: ${text} on ${ground} is ${contrast(text, ground).toFixed(2)}`);
    }
  }
});

test('the saved look is kept, and a missing or damaged one becomes light and emerald', () => {
  const standard = { mode: 'light', tone: 'emerald', phoneDark: false };
  for (const saved of [null, undefined, 'dark', 7, {}, { mode: 'blue', tone: 1 }]) assert.deepEqual(plain(readChoice(saved)), standard);
  for (const { mode } of MODES) for (const { tone } of TONES) assert.deepEqual(plain(readChoice(plain({ mode, tone, phoneDark: true }))), { mode, tone, phoneDark: true });
});

test('"Same as phone" follows the phone, the other two do not', () => {
  const dark = (mode, phoneDark) => themeFor({ mode, tone: 'brass', phoneDark }).dark;
  assert.deepEqual([dark('auto', true), dark('auto', false), dark('light', true), dark('dark', false)], [true, false, false, true]);
  assert.equal(themeFor({ mode: 'auto', tone: 'brass', phoneDark: true }), themeOf(true, 'brass'));
});

test('the dial colours the quarters that were worked today', () => {
  const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute);
  const now = at(28, 14, 10).getTime();
  const worked = (sessions) => [...workedQuarters(sessions, now)].flatMap((value, index) => value === '1' ? [index] : []);
  assert.equal(workedQuarters([], now).length, 96);
  assert.deepEqual(worked([]), []);
  assert.deepEqual(worked([{ checkInTime: at(28, 8, 10).toISOString(), checkOutTime: at(28, 8, 45).toISOString() }]), [32, 33, 34]);
  // Still open: up to now, and nothing after it.
  assert.deepEqual(worked([{ checkInTime: at(28, 13, 40).toISOString(), checkOutTime: null }]), [54, 55, 56]);
  // From yesterday: only today's part.
  assert.deepEqual(worked([{ checkInTime: at(27, 22).toISOString(), checkOutTime: at(28, 0, 20).toISOString() }]), [0, 1]);
  assert.deepEqual(worked([{ checkInTime: at(27, 9).toISOString(), checkOutTime: at(27, 18).toISOString() }]), []);
  assert.deepEqual(worked([{ checkInTime: 'broken', checkOutTime: null }]), []);
  assert.equal(currentQuarter(now), 56);
});

test('times read like a person would write them', () => {
  assert.deepEqual([hoursAndMinutes(0), hoursAndMinutes(17_640), hoursAndMinutes(36_059)], ['0:00', '4:54', '10:00']);
  assert.deepEqual([lengthOf(0), lengthOf(57.9), lengthOf(161)], ['0m', '57m', '2h 41m']);
  const iso = (hour, minute) => new Date(2026, 11, 28, hour, minute).toISOString();
  assert.equal(spanOf(iso(10, 5), iso(11, 2)), '10:05 to 11:02 AM');
  assert.equal(spanOf(iso(11, 20), iso(13, 5)), '11:20 AM to 1:05 PM');
  assert.equal(spanOf(iso(11, 20), null), '11:20 AM to now');
});
