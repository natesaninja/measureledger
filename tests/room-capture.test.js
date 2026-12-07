import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyReading, backStep, gotoStep, HALF_INCH_M, loadCapture, openingArea, redoLast, roomMath, saveCapture, skipStep, startSession,
} from '../js/room-capture.js';

const reading = (value, counts, at) => ({ value, counts, at });

test('a reading fills the current step and the next one advances', () => {
  let s = startSession({ id: 'cap', roomName: 'Kitchen', template: 'rectangle', doors: 1, windows: 0 });
  assert.equal(s.steps[0].prompt, 'Press measure: Wall A length');
  assert.equal(s.steps.length, 6);
  const a = applyReading(s, reading(4, 40000, '2026-12-07T20:00:00.000Z'), 1_000);
  assert.equal(a.action, 'filled');
  assert.equal(a.session.steps[0].value, 4);
  assert.equal(a.session.steps[0].counts, 40000);
  assert.equal(a.session.index, 1);
  assert.equal(a.session.steps[1].prompt, 'Press measure: Wall B width');
  const b = applyReading(a.session, reading(3, 30000, '2026-12-07T20:00:02.000Z'), 3_000);
  assert.equal(b.session.index, 2);
  assert.equal(b.session.steps[1].value, 3);
  s = gotoStep(b.session, 0);
  const again = applyReading(s, reading(4.1, 41000), 5_000);
  assert.equal(again.session.steps[0].value, 4.1);
  assert.equal(again.session.index, 1);
  const skipped = skipStep(again.session);
  assert.equal(skipped.index, 2);
  assert.equal(skipped.steps[1].skipped, true);
  assert.equal(backStep(skipped).index, 1);
  const redone = redoLast(again.session);
  assert.equal(redone.steps[0].value, null);
  assert.equal(redone.index, 0);
});

test('the same reading inside one second does not advance, and Use it does', () => {
  const s = startSession({ id: 'cap', roomName: 'Kitchen', template: 'rectangle' });
  const first = applyReading(s, reading(2.203, 22030), 10_000);
  const dup = applyReading(first.session, reading(2.203, 22030), 10_500);
  assert.equal(dup.action, 'duplicate');
  assert.equal(dup.session.index, 1);
  assert.equal(dup.session.steps[1].value, null);
  const used = applyReading(dup.session, dup.reading, 10_500, { force: true });
  assert.equal(used.action, 'filled');
  assert.equal(used.session.steps[1].value, 2.203);
  assert.equal(used.session.index, 2);
  const later = applyReading(used.session, reading(2.203, 22030), 10_500 + 1000);
  assert.equal(later.action, 'filled');
  assert.equal(later.session.steps[2].value, 2.203);
  const other = applyReading(first.session, reading(2.204, 22040), 10_400);
  assert.equal(other.action, 'filled');
  assert.equal(applyReading(null, reading(1, 1), 0).action, 'idle');
});

test('rectangle area, volume, and the half-inch squareness check', () => {
  let s = startSession({ id: 'cap', roomName: 'Kitchen', template: 'rectangle', doors: 1 });
  const fill = (session, values) => {
    let cur = session;
    for (const v of values) {
      const hit = applyReading(cur, reading(v, Math.round(v * 10000)), (cur.lastAt || 0) + 2000);
      assert.equal(hit.action, 'filled');
      cur = hit.session;
    }
    return cur;
  };
  s = fill(s, [3, 4, 2.5, 5, 0.8, 2]);
  const ok = roomMath(s);
  assert.equal(ok.floor, 12);
  assert.equal(ok.perimeter, 14);
  assert.equal(ok.grossWall, 35);
  assert.equal(ok.openingArea, 1.6);
  assert.equal(ok.wall, 33.4);
  assert.equal(ok.volume, 30);
  assert.equal(ok.square.ideal, 5);
  assert.equal(ok.square.diff, 0);
  assert.equal(ok.square.square, true);
  assert.ok(Math.abs(HALF_INCH_M - 0.0127) < 1e-12);
  const onTol = roomMath(fill(startSession({ template: 'rectangle' }), [3, 4, 2.5, 5 + HALF_INCH_M]));
  assert.equal(onTol.square.square, true);
  const over = roomMath(fill(startSession({ template: 'rectangle' }), [3, 4, 2.5, 5 + HALF_INCH_M + 0.0001]));
  assert.equal(over.square.square, false);
  assert.ok(over.square.diff > HALF_INCH_M);
  assert.equal(openingArea([]), 0);
  assert.equal(roomMath(startSession({ template: 'custom', names: ['Niche'] })), null);
});

test('an unfinished room round-trips through local storage', () => {
  const s = applyReading(startSession({ id: 'cap', roomName: 'Bath', template: 'custom', names: 'Niche width\nNiche depth' }), reading(0.4, 4000), 50).session;
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  saveCapture(s, storage);
  const loaded = loadCapture(storage);
  assert.equal(loaded.roomName, 'Bath');
  assert.equal(loaded.steps[0].value, 0.4);
  assert.equal(loaded.index, 1);
  assert.equal(loaded.steps[1].label, 'Niche depth');
  saveCapture(null, storage);
  assert.equal(loadCapture(storage), null);
});
