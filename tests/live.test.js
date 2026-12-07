import test from 'node:test';
import assert from 'node:assert/strict';
import { crc16Xmodem, decodeS50Payload, S50_DIST_SCALE_M } from '../js/ble.js';
import { agoText, clearLive, emptyLive, loadLive, pushReading, readingFromDecoded, saveLive, LIVE_MAX } from '../js/live.js';

function frame(distBytes) {
  const body = new Uint8Array(20);
  body.set(new TextEncoder().encode('APP:DIST'));
  body[8] = 8;
  body[10] = distBytes[0]; body[11] = distBytes[1];
  body[16] = 0x80;
  const crc = crc16Xmodem(body, 0, 18);
  body[18] = crc & 0xff; body[19] = crc >> 8;
  return body;
}

test('0e 56 is 22030 counts, 2.203 m, about 7.228 ft, and becomes a history row', () => {
  const bytes = frame([0x0e, 0x56]);
  const decoded = decodeS50Payload(new DataView(bytes.buffer));
  assert.equal(decoded.counts, 22030);
  assert.equal(decoded.checksumOk, true);
  assert.equal(S50_DIST_SCALE_M, 1e-4);
  assert.ok(Math.abs(decoded.value - 2.203) < 1e-12);
  assert.ok(Math.abs(decoded.value / 0.3048 - 7.228) < 0.001);
  const row = readingFromDecoded(decoded, { id: 'shot', at: '2026-12-07T19:00:00.000Z', hex: '0e 56', deviceName: 'S50_M54585' });
  assert.equal(row.counts, 22030);
  assert.equal(row.deviceName, 'S50_M54585');
  assert.equal(readingFromDecoded({ unknown: true, tag: 'APP:ANGL', value: null }), null);
  const state = pushReading(emptyLive(), row);
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  saveLive(state, storage);
  assert.equal(loadLive(storage).readings[0].value, row.value);
  assert.equal(agoText(row.at, Date.parse(row.at) + 12000), '12s ago');
});

test('history keeps the newest 100 and clear wipes them', () => {
  let state = emptyLive();
  for (let i = 0; i < 120; i++) state = pushReading(state, { id: 'r' + i, at: new Date(i * 1000).toISOString(), value: i, kind: 'length' });
  assert.equal(state.readings.length, LIVE_MAX);
  assert.equal(state.readings[0].id, 'r119');
  assert.equal(state.readings[99].id, 'r20');
  assert.deepEqual(clearLive(), emptyLive());
});
