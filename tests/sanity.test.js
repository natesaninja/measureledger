import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CROSS_CHECK_PERCENT, MAX_HEIGHT_M, MAX_LENGTH_M, MIN_HEIGHT_M, MIN_LENGTH_M, OPPOSITE_ABS_M, OPPOSITE_PERCENT,
  RESHOOT_PERCENT, checkOutlier, checkPlausible, checkReshoot, crossCheck, oppositeThreshold, oppositeWallWarning, roomWarnings,
} from '../js/sanity.js';

const IN = 0.0254;

test('opposite walls stay quiet at the threshold and warn just past it', () => {
  assert.equal(OPPOSITE_PERCENT, 0.02);
  assert.equal(OPPOSITE_ABS_M, 2 * IN);
  const small = 1;
  assert.equal(oppositeThreshold(small, small + OPPOSITE_ABS_M), OPPOSITE_ABS_M);
  assert.equal(oppositeWallWarning(small, small + OPPOSITE_ABS_M), null);
  const overAbs = oppositeWallWarning(small, small + OPPOSITE_ABS_M + 1e-6);
  assert.equal(overAbs.code, 'opposite');
  assert.match(overAbs.message, /Opposite walls differ by .+ — reshoot one\?/);
  const a = 10;
  const atTwoPercent = a / (1 - OPPOSITE_PERCENT);
  assert.ok(Math.abs(atTwoPercent - a) > OPPOSITE_ABS_M);
  assert.equal(oppositeWallWarning(a, atTwoPercent), null);
  assert.equal(oppositeWallWarning(a, atTwoPercent + 1e-6).code, 'opposite');
  assert.equal(oppositeWallWarning(2, null), null);
  const shown = oppositeWallWarning(2, 2 + 3.25 * IN);
  assert.equal(shown.message, 'Opposite walls differ by 3 1/4 in — reshoot one?');
});

test('a checked opposite pair does not nag again', () => {
  const session = {
    steps: [
      { key: 'length', role: 'length', value: 2, checked: true },
      { key: 'lengthOpp', role: 'length', value: 2 + 3.25 * IN },
    ],
  };
  assert.equal(roomWarnings(session).length, 0);
  session.steps[0].checked = false;
  assert.equal(roomWarnings(session)[0].message, 'Opposite walls differ by 3 1/4 in — reshoot one?');
});

test('area, volume, and Pythagoras cross-checks use a 1% edge', () => {
  assert.equal(CROSS_CHECK_PERCENT, 0.01);
  const area = (value) => ({ kind: 'area', final: true, side1: 2, side2: 3, value });
  assert.deepEqual(crossCheck(area(6)), []);
  assert.deepEqual(crossCheck(area(6 * 1.005)), []);
  assert.match(crossCheck(area(6 * 1.02))[0].message, /^Area differs from L×W by /);
  const vol = (value) => ({ kind: 'volume', final: true, side1: 2, side2: 3, side3: 4, value });
  assert.deepEqual(crossCheck(vol(24)), []);
  assert.deepEqual(crossCheck(vol(24 * 1.005)), []);
  assert.match(crossCheck(vol(24 * 1.02))[0].message, /^Volume differs from L×W×H by /);
  const py = (value, leg = 3, hyp = 5) => ({ modeName: 'pythagoras', final: true, hyp, leg, value });
  assert.deepEqual(crossCheck(py(4)), []);
  assert.deepEqual(crossCheck(py(4 * 1.005)), []);
  assert.match(crossCheck(py(4 * 1.02))[0].message, /^Pythagoras differs from the sides by /);
  assert.equal(crossCheck(py(0, 5, 5))[0].message, 'Leg is not shorter than the hypotenuse');
  assert.equal(crossCheck(py(0, 6, 5))[0].message, 'Leg is not shorter than the hypotenuse');
  assert.deepEqual(crossCheck({ ...py(9), final: false, progress: true }), []);
});

test('plausibility edges: 5 cm, 60 m, and a 1.8–4.3 m ceiling', () => {
  assert.equal(MIN_LENGTH_M, 0.05);
  assert.equal(MAX_LENGTH_M, 60);
  assert.deepEqual(checkPlausible(0.05), []);
  assert.deepEqual(checkPlausible(60), []);
  assert.equal(checkPlausible(0.05 - 1e-9)[0].message, 'Shorter than 5 cm');
  assert.equal(checkPlausible(60 + 1e-6)[0].message, 'Longer than 60 m');
  assert.equal(MIN_HEIGHT_M, 1.8);
  assert.equal(MAX_HEIGHT_M, 4.3);
  assert.deepEqual(checkPlausible(1.8, { height: true }).filter(w => w.code === 'height'), []);
  assert.deepEqual(checkPlausible(4.3, { height: true }).filter(w => w.code === 'height'), []);
  assert.equal(checkPlausible(1.8 - 1e-9, { height: true }).find(w => w.code === 'height').message, 'Ceiling height is outside 6–14 ft');
  assert.equal(checkPlausible(4.3 + 1e-6, { height: true }).find(w => w.code === 'height').message, 'Ceiling height is outside 6–14 ft');
  assert.equal(checkPlausible(1.5).length, 0);
});

test('a reshoot at exactly 10% is quiet, and the outlier check stays off without same-spot', () => {
  assert.equal(RESHOOT_PERCENT, 0.10);
  assert.equal(checkReshoot(10, 11), null);
  assert.equal(checkReshoot(10, 9), null);
  const jump = checkReshoot(10, 11 + 1e-6);
  assert.equal(jump.code, 'reshoot');
  assert.match(jump.message, /^New shot differs by .+ — pick one$/);
  assert.equal(checkOutlier(99, [10, 10, 10]), null);
  assert.equal(checkOutlier(11, [10, 10, 10], { sameSpot: true }), null);
  assert.equal(checkOutlier(11.2, [10, 10, 10], { sameSpot: true }).code, 'outlier');
  assert.equal(checkOutlier(20, [10, 10], { sameSpot: true }), null);
});
