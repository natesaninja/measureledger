import test from 'node:test';
import assert from 'node:assert/strict';
import { crc16Xmodem, decodeS50Payload, S50_DIST_SCALE_M, S50_VOL_SCALE_M3 } from '../js/ble.js';
import { formatLiveReading, readingFromDecoded } from '../js/live.js';
import { applyReading, gotoStep, startSession } from '../js/room-capture.js';
import { formatLength, formatVolume } from '../js/units.js';

const VOL1 = '41 50 50 3a 44 49 53 54 18 00 64 37 00 00 00 06 01 00 ff ff ff 7f ff ff ff 7f ff ff ff 7f 64 37 00 00 a6 b4';
const VOL2 = '41 50 50 3a 44 49 53 54 18 00 08 2f 00 00 00 06 02 00 ff ff ff 7f ff ff ff 7f 08 2f 00 00 64 37 00 00 5c 9e';
const VOLF = '41 50 50 3a 44 49 53 54 18 00 f2 4e 00 00 00 06 80 00 7a 0d 00 00 f2 4e 00 00 08 2f 00 00 64 37 00 00 75 41';
const PY1 = '41 50 50 3a 44 49 53 54 18 00 e6 37 00 00 00 0a 01 00 ff ff ff 7f ff ff ff 7f e6 37 00 00 ff ff ff 7f cf 56';
const PYF = '41 50 50 3a 44 49 53 54 18 00 fc 49 00 00 00 0a 80 00 7a 30 00 00 e6 37 00 00 fc 49 00 00 ff ff ff 7f bd 19';
const bytes = hex => Uint8Array.from(hex.split(' ').map(h => parseInt(h, 16)));
const M_PER_FT = 0.3048;
const ft = m => m / M_PER_FT;

function crcOk(raw) {
  assert.equal(raw.length, 36);
  const decoded = decodeS50Payload(raw);
  assert.equal(decoded.checksumOk, true);
  assert.equal(decoded.rejected, false);
  assert.equal(crc16Xmodem(raw, 0, 34), raw[34] | (raw[35] << 8));
  return decoded;
}

test('volume step 1 is progress: 14180 counts, 1.418 m, about 4.652 ft, not saved', () => {
  const decoded = crcOk(bytes(VOL1));
  assert.equal(decoded.mode, 0x06);
  assert.equal(decoded.flags, 1);
  assert.equal(decoded.progress, true);
  assert.equal(decoded.final, false);
  assert.equal(decoded.counts, 14180);
  assert.equal(decoded.side1Counts, 14180);
  assert.equal(decoded.side2, null);
  assert.equal(decoded.volume, null);
  assert.ok(Math.abs(decoded.distance - 1.418) < 1e-12);
  assert.ok(Math.abs(ft(decoded.distance) - 4.652) < 0.001);
  assert.equal(readingFromDecoded(decoded), null);
  assert.equal(formatLiveReading(decoded, 'ft').line, `Volume 1/3: ${formatLength(decoded.distance, 'ft')}`);
});

test('volume step 2 is progress and keeps side 1', () => {
  const decoded = crcOk(bytes(VOL2));
  assert.equal(decoded.flags, 2);
  assert.equal(decoded.progress, true);
  assert.equal(decoded.counts, 12040);
  assert.equal(decoded.side2Counts, 12040);
  assert.equal(decoded.side1Counts, 14180);
  assert.ok(Math.abs(decoded.distance - 1.204) < 1e-12);
  assert.ok(Math.abs(ft(decoded.distance) - 3.950) < 0.001);
  assert.equal(readingFromDecoded(decoded), null);
  assert.match(formatLiveReading(decoded, 'ft').line, /^Volume 2\/3: /);
});

test('volume final is one volume: 3450 counts, 3.450 m³, about 121.84 ft³, three sides', () => {
  const decoded = crcOk(bytes(VOLF));
  assert.equal(decoded.flags, 0x80);
  assert.equal(decoded.final, true);
  assert.equal(decoded.progress, false);
  assert.equal(decoded.kind, 'volume');
  assert.equal(decoded.volumeCounts, 3450);
  assert.equal(decoded.value, 3450 * S50_VOL_SCALE_M3);
  assert.ok(Math.abs(decoded.value - 3.45) < 1e-12);
  assert.ok(Math.abs(decoded.value / (M_PER_FT ** 3) - 121.836) < 0.01);
  assert.equal(decoded.side1Counts, 14180);
  assert.equal(decoded.side2Counts, 12040);
  assert.equal(decoded.side3Counts, 20210);
  assert.ok(Math.abs(ft(decoded.side1) - 4.652) < 0.001);
  assert.ok(Math.abs(ft(decoded.side2) - 3.950) < 0.001);
  assert.ok(Math.abs(ft(decoded.side3) - 6.631) < 0.001);
  const row = readingFromDecoded(decoded, { id: 'vol' });
  assert.equal(row.kind, 'volume');
  assert.equal(row.side1, decoded.side1);
  assert.equal(row.side2, decoded.side2);
  assert.equal(row.side3, decoded.side3);
  const line = formatLiveReading(row, 'ft').line;
  assert.equal(line, `${formatVolume(row.value, 'ft')} (${formatLength(row.side1, 'ft')} × ${formatLength(row.side2, 'ft')} × ${formatLength(row.side3, 'ft')})`);
  assert.match(line, /121\.84 ft³/);
});

test('pythagoras step 1 is progress: 14310 counts, about 4.695 ft, not saved', () => {
  const decoded = crcOk(bytes(PY1));
  assert.equal(decoded.mode, 0x0a);
  assert.equal(decoded.flags, 1);
  assert.equal(decoded.progress, true);
  assert.equal(decoded.counts, 14310);
  assert.equal(decoded.hypCounts, 14310);
  assert.equal(decoded.leg, null);
  assert.equal(decoded.result, null);
  assert.ok(Math.abs(decoded.distance - 14310 * S50_DIST_SCALE_M) < 1e-12);
  assert.ok(Math.abs(ft(decoded.distance) - 4.695) < 0.001);
  assert.equal(readingFromDecoded(decoded), null);
  assert.match(formatLiveReading(decoded, 'ft').line, /^Pythagoras 1\/2: /);
});

test('pythagoras final is one length: longer side is the hypotenuse', () => {
  const decoded = crcOk(bytes(PYF));
  assert.equal(decoded.flags, 0x80);
  assert.equal(decoded.final, true);
  assert.equal(decoded.kind, 'length');
  assert.equal(decoded.modeName, 'pythagoras');
  assert.equal(decoded.resultCounts, 12410);
  assert.equal(decoded.value, 12410 * S50_DIST_SCALE_M);
  assert.ok(Math.abs(decoded.value - 1.241) < 1e-12);
  assert.ok(Math.abs(ft(decoded.value) - 4.072) < 0.001);
  assert.equal(decoded.hypCounts, 18940);
  assert.equal(decoded.legCounts, 14310);
  assert.ok(decoded.hyp > decoded.leg);
  assert.ok(Math.abs(ft(decoded.hyp) - 6.214) < 0.001);
  assert.ok(Math.abs(ft(decoded.leg) - 4.695) < 0.001);
  const row = readingFromDecoded(decoded, { id: 'py' });
  assert.equal(row.kind, 'length');
  assert.equal(row.value, decoded.value);
  const line = formatLiveReading(row, 'ft').line;
  assert.equal(line, `${formatLength(row.value, 'ft')} (Pythagoras: hyp ${formatLength(row.hyp, 'ft')}, leg ${formatLength(row.leg, 'ft')})`);
  const session = gotoStep(startSession({ id: 'cap', roomName: 'Kitchen', template: 'rectangle' }), 2);
  const hit = applyReading(session, { value: row.value, counts: row.counts, at: '2026-12-07T20:00:00.000Z' }, 5000);
  assert.equal(hit.action, 'filled');
  assert.equal(hit.session.steps[2].value, row.value);
  assert.equal(hit.session.steps.filter(s => s.value != null).length, 1);
});
