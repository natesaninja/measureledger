import test from 'node:test';
import assert from 'node:assert/strict';
import { finishOnboarding, loadLastMeter, markModeSeen, matchesMode, modeNeedsIntro, onboardingDone, rememberMeter, tabFor } from '../js/guide.js';
import { parseBatteryLevel, pickReconnectTarget } from '../js/ble.js';

function mem() {
  const data = new Map();
  return { getItem: k => data.has(k) ? data.get(k) : null, setItem: (k, v) => data.set(k, String(v)) };
}

test('bottom tabs still reach every existing screen', () => {
  assert.equal(tabFor('#/'), 'measure');
  assert.equal(tabFor('#/measure'), 'measure');
  assert.equal(tabFor('#/live'), 'measure');
  assert.equal(tabFor('#/projects'), 'projects');
  assert.equal(tabFor('#/p/abc'), 'projects');
  assert.equal(tabFor('#/plan/abc'), 'projects');
  assert.equal(tabFor('#/estimate/abc'), 'projects');
  assert.equal(tabFor('#/report/abc/detailed'), 'projects');
  assert.equal(tabFor('#/capture?project=abc'), 'projects');
  assert.equal(tabFor('#/tools'), 'tools');
  assert.equal(tabFor('#/calc'), 'tools');
  assert.equal(tabFor('#/compare?label=Wall'), 'tools');
  assert.equal(tabFor('#/search'), 'tools');
  assert.equal(tabFor('#/more'), 'more');
  assert.equal(tabFor('#/settings'), 'more');
  assert.equal(tabFor('#/ble'), 'more');
  assert.equal(tabFor('#/audit'), 'more');
});

test('a mode explanation shows once, and onboarding can be skipped', () => {
  const store = mem();
  assert.equal(modeNeedsIntro('area', store), true);
  assert.equal(modeNeedsIntro('distance', store), true);
  markModeSeen('area', store);
  assert.equal(modeNeedsIntro('area', store), false);
  assert.equal(modeNeedsIntro('volume', store), true);
  assert.equal(onboardingDone(store), false);
  finishOnboarding(store);
  assert.equal(onboardingDone(store), true);
});

test('reconnect picks the last S50, and battery is only a percentage', () => {
  const devices = [{ id: 'a', name: 'Headphones' }, { id: 'b', name: 'S50_1842' }, { id: 'c', name: 'Other' }];
  assert.equal(pickReconnectTarget(devices, { id: 'c', name: 'Other' }).id, 'c');
  assert.equal(pickReconnectTarget(devices, { id: 'missing', name: 'S50_1842' }).id, 'b');
  assert.equal(pickReconnectTarget(devices, null).id, 'b');
  assert.equal(pickReconnectTarget([{ id: 'a', name: 'Phone' }], null), null);
  const store = mem();
  rememberMeter({ id: 'b', name: 'S50_1842' }, store);
  assert.deepEqual(loadLastMeter(store), { id: 'b', name: 'S50_1842' });
  assert.equal(parseBatteryLevel(new DataView(Uint8Array.of(80).buffer)), 80);
  assert.equal(parseBatteryLevel(new DataView(Uint8Array.of(200).buffer)), null);
  assert.equal(parseBatteryLevel(null), null);
  assert.equal(matchesMode({ kind: 'area' }, 'area'), true);
  assert.equal(matchesMode({ kind: 'length', modeName: 'pythagoras' }, 'distance'), false);
  assert.equal(matchesMode({ kind: 'length', modeName: 'pythagoras' }, 'pythagoras'), true);
  assert.equal(matchesMode({ kind: 'volume' }, 'volume'), true);
});
