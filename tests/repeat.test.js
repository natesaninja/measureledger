import test from 'node:test';
import assert from 'node:assert/strict';
import { crc16Xmodem, decodeS50Payload } from '../js/ble.js';
import {
  SHOT_ECHO_MS, SPREAD_ABS_IN_M, SPREAD_ABS_MM_M, SPREAD_PERCENT,
  dropOutlier, isRepeatableDistance, liveSpotWarning, outlierIndex, pushDistance, pushRunning,
  settleShots, shotsSetting, spreadThresholdM, spreadWarning,
} from '../js/repeat.js';
import { applyReading, measurementDrafts, startSession } from '../js/room-capture.js';
import { migrate } from '../js/model.js';
import { newMeasurement } from '../js/model.js';
import { parseImport, toCSV } from '../js/csv.js';
import { loadLive, saveLive } from '../js/live.js';

function distFrame(distBytes) {
  const body = new Uint8Array(20);
  body.set(new TextEncoder().encode('APP:DIST'));
  body[8] = 8;
  body[10] = distBytes[0]; body[11] = distBytes[1]; body[12] = distBytes[2]; body[13] = distBytes[3];
  body[16] = 0x80;
  const crc = crc16Xmodem(body, 0, 18);
  body[18] = crc & 0xff; body[19] = crc >> 8;
  return body;
}

function decode(bytes) {
  return decodeS50Payload(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

test('mean and median, including a 3-shot outlier', () => {
  // 2.000, 2.001, 2.020 m. 0.5% of 2.020 is 0.0101 m, above the 6 mm floor.
  // The third shot is 20 mm and 19 mm off the other two; those two differ by 1 mm.
  const shots = [
    { value: 2, counts: 20000, atMs: 0 },
    { value: 2.001, counts: 20010, atMs: 7000 },
    { value: 2.02, counts: 20200, atMs: 14000 },
  ];
  const settled = settleShots(shots, { unit: 'm' });
  assert.equal(settled.outlier, 2);
  assert.equal(outlierIndex(shots, 'm'), 2);
  assert.ok(Math.abs(settled.mean - (2 + 2.001 + 2.02) / 3) < 1e-12);
  assert.equal(settled.median, 2.001);
  assert.equal(settled.value, settled.median);
  assert.equal(settled.warning.code, 'shot-outlier');
  const close = settleShots([{ value: 2 }, { value: 2.001 }, { value: 2.002 }], { unit: 'm' });
  assert.equal(close.outlier, -1);
  assert.equal(close.warning, null);
  assert.ok(Math.abs(close.value - 2.001) < 1e-12);
  const pair = settleShots([{ value: 2 }, { value: 2.02 }], { unit: 'm' });
  assert.equal(pair.outlier, -1);
  assert.equal(pair.warning.code, 'spread');
  assert.ok(Math.abs(pair.value - 2.01) < 1e-12);
  const dropped = dropOutlier(shots, { unit: 'm' });
  assert.equal(dropped.shots.length, 2);
  assert.ok(Math.abs(dropped.value - 2.0005) < 1e-12);
  assert.equal(dropped.warning, null);
  assert.equal(dropOutlier([{ value: 2 }, { value: 2.02 }], { unit: 'm' }), null);
});

test('spread threshold is 0.5% or 1/4 in, and 6 mm in metric', () => {
  assert.equal(SPREAD_PERCENT, 0.005);
  assert.equal(SPREAD_ABS_IN_M, 0.25 * 0.0254);
  assert.equal(SPREAD_ABS_MM_M, 0.006);
  const a = 1;
  assert.equal(spreadWarning([a, a + SPREAD_ABS_IN_M], 'ftin'), null);
  assert.equal(spreadWarning([a, a + SPREAD_ABS_IN_M], 'ft'), null);
  assert.equal(spreadWarning([a, a + SPREAD_ABS_IN_M + 1e-6], 'in').code, 'spread');
  assert.equal(spreadWarning([a, a + SPREAD_ABS_MM_M], 'm'), null);
  assert.equal(spreadWarning([a, a + SPREAD_ABS_MM_M], 'cm'), null);
  assert.equal(spreadWarning([a, a + SPREAD_ABS_MM_M + 1e-6], 'mm').code, 'spread');
  // 1/4 in is wider than 6 mm, so the same pair is quiet in feet and a warning in metres.
  assert.equal(spreadWarning([a, a + SPREAD_ABS_IN_M], 'm').code, 'spread');
  assert.ok(spreadThresholdM([a, a + 0.001], 'ftin') === SPREAD_ABS_IN_M);
  assert.ok(spreadThresholdM([a, a + 0.001], 'mm') === SPREAD_ABS_MM_M);
  const base = 20;
  const edge = base / (1 - SPREAD_PERCENT);
  assert.ok(edge - base > SPREAD_ABS_IN_M);
  assert.equal(spreadWarning([base, edge], 'ftin'), null);
  assert.equal(spreadWarning([base, edge], 'm'), null);
  assert.equal(spreadWarning([base, edge + 1e-6], 'ft').code, 'spread');
  assert.equal(spreadWarning([base, edge + 1e-6], 'mm').code, 'spread');
});

test('default 1 saves every shot and does not average or drop repeats', () => {
  assert.equal(shotsSetting(undefined), 1);
  assert.equal(shotsSetting(null), 1);
  assert.equal(shotsSetting(1), 1);
  assert.equal(shotsSetting('2'), 2);
  assert.equal(shotsSetting(3), 3);
  assert.equal(shotsSetting(4), 1);
  let group = { shots: [] };
  const saved = [];
  let t = 0;
  for (let i = 0; i < 4; i++) {
    const hit = pushDistance(group, { value: 7.294, counts: 72940 }, { now: t, shotsPer: 1 });
    assert.equal(hit.action, 'save');
    assert.equal(hit.reading.shots, undefined);
    assert.equal(hit.reading.value, 7.294);
    saved.push(hit.reading.value);
    group = hit.group;
    t += 100;
  }
  assert.equal(saved.length, 4);
  const implied = pushDistance({ shots: [] }, { value: 1.25, counts: 12500 }, { now: 0 });
  assert.equal(implied.action, 'save');
  assert.equal(implied.reading.value, 1.25);
});

test('identical S50 frames 7s apart each count: mean 7.2938 m, spread 1 mm, no warning', () => {
  // Nathan's meter, distance mode, five presses about 7 s apart.
  // Short 20-byte APP:DIST, len 0x08, flags 0x80, mode 0.
  // The last four presses are this exact frame, counts 72940, CRC b5 06.
  const repeated = Uint8Array.from('41 50 50 3a 44 49 53 54 08 00 ec 1c 01 00 00 00 80 00 b5 06'.split(' ').map(h => parseInt(h, 16)));
  const firstBytes = distFrame([0xe2, 0x1c, 0x01, 0x00]);
  const first = decode(firstBytes);
  const again = decode(repeated);
  assert.equal(again.checksumOk, true);
  assert.equal(again.final, true);
  assert.equal(again.mode, 0);
  assert.equal(again.counts, 72940);
  assert.ok(Math.abs(again.value - 7.294) < 1e-12);
  assert.equal(first.counts, 72930);
  assert.ok(Math.abs(first.value - 7.293) < 1e-12);
  const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  let shots = [];
  let t = 1_700_000_000_000;
  for (const [decoded, bytes] of [[first, firstBytes], [again, repeated], [again, repeated], [again, repeated], [again, repeated]]) {
    const hit = pushRunning(shots, { value: decoded.value, counts: decoded.counts, hex: hex(bytes) }, { now: t });
    assert.equal(hit.action, 'took');
    shots = hit.shots;
    t += 7000;
  }
  assert.equal(shots.length, 5);
  const settled = settleShots(shots, { unit: 'm' });
  // (7.293 + 7.294 × 4) / 5 = 7.2938 m. Spread is 1 mm, under both 0.5% and 6 mm.
  assert.ok(Math.abs(settled.mean - 7.2938) < 1e-9);
  assert.ok(Math.abs(settled.spread - 0.001) < 1e-9);
  assert.equal(settled.value, settled.mean);
  assert.equal(settled.warning, null);
  assert.equal(spreadWarning(shots, 'ftin'), null);
  assert.equal(liveSpotWarning(shots), null);
  const echo = pushRunning([shots[1]], { value: again.value, counts: again.counts, hex: hex(repeated) }, { now: shots[1].atMs + 200 });
  assert.equal(echo.action, 'echo');
  assert.equal(echo.shots.length, 1);
  const kept = pushRunning([shots[1]], { value: again.value, counts: again.counts, hex: hex(repeated) }, { now: shots[1].atMs + SHOT_ECHO_MS });
  assert.equal(kept.action, 'took');
  assert.equal(kept.shots.length, 2);
  assert.equal(SHOT_ECHO_MS, 400);
});

test('area, volume, and Pythagoras are not averaged', () => {
  assert.equal(isRepeatableDistance({ value: 7.294, kind: 'length', mode: 0, modeName: 'distance' }), true);
  assert.equal(isRepeatableDistance({ value: 3, kind: 'area', modeName: 'area' }), false);
  assert.equal(isRepeatableDistance({ value: 3, kind: 'volume', modeName: 'volume' }), false);
  assert.equal(isRepeatableDistance({ value: 4, kind: 'length', modeName: 'pythagoras', mode: 0x0a }), false);
  assert.equal(isRepeatableDistance({ value: 1, progress: true, kind: 'length', modeName: 'distance', mode: 0 }), false);
});

test('saved measurements without shots still load, and shots round-trip', () => {
  const old = migrate({
    schemaVersion: 3,
    projects: [{ id: 'p', name: 'Old', form: {} }],
    measurements: [{ id: 'm', projectId: 'p', label: 'Wall', value: 2.2, kind: 'length', mode: 'distance', source: 'ble' }],
    settings: { unit: 'ft', denom: 16, ftDigits: 3 },
  });
  assert.equal(old.settings.shots, 1);
  assert.equal(old.measurements[0].value, 2.2);
  assert.equal(old.measurements[0].shots, undefined);
  const imported = parseImport(toCSV(old.measurements));
  assert.equal(imported.items[0].value, 2.2);
  assert.equal(imported.items[0].shots, undefined);
  const averaged = newMeasurement({ label: 'Wall', value: 1.5005 });
  averaged.shots = [{ value: 1.5 }, { value: 1.501 }];
  averaged.spread = 0.001;
  const back = parseImport(toCSV([averaged]));
  assert.equal(back.items.length, 1);
  assert.equal(back.items[0].value, 1.5005);
  assert.deepEqual(back.items[0].shots.map(s => s.value), [1.5, 1.501]);
  assert.equal(back.items[0].spread, 0.001);
  const legacy = parseImport('label,value_m\nWall,2.2\n');
  assert.equal(legacy.items[0].value, 2.2);
  assert.equal(legacy.items[0].shots, undefined);
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  saveLive({ readings: [{ id: 'a', value: 1, at: '2020-01-01T00:00:00.000Z' }] }, storage);
  assert.equal(loadLive(storage).readings[0].value, 1);
  assert.equal(loadLive(storage).repeat, null);
  const session = applyReading(startSession({ id: 'cap', roomName: 'Bath' }), {
    value: 2.001, counts: 20010, shots: [{ value: 2 }, { value: 2.001 }, { value: 2.002 }], spread: 0.002,
  }, 1000, { force: true });
  const draft = measurementDrafts(session.session)[0];
  assert.equal(draft.value, 2.001);
  assert.equal(draft.shots.length, 3);
  assert.equal(draft.spread, 0.002);
});
