import test from 'node:test';
import assert from 'node:assert/strict';
import { crc16Xmodem, decodeS50Payload, pushS50Bytes, S50_AREA_SCALE_M2, S50_DIST_SCALE_M } from '../js/ble.js';
import { formatLiveReading, readingFromDecoded } from '../js/live.js';
import { applyAreaFrame, startSession } from '../js/room-capture.js';
import { formatArea, formatLength } from '../js/units.js';

const FRAME_A = '41 50 50 3a 44 49 53 54 18 00 b6 3f 00 00 00 05 01 00 ff ff ff 7f ff ff ff 7f ff ff ff 7f b6 3f 00 00 b5 2f';
const FRAME_B = '41 50 50 3a 44 49 53 54 18 00 12 48 00 00 00 05 80 00 c1 0b 00 00 90 0f 01 00 12 48 00 00 b6 3f 00 00 3c 20';
const bytes = hex => Uint8Array.from(hex.split(' ').map(h => parseInt(h, 16)));
const M_PER_FT = 0.3048;

test('area frame A is the first shot: 16310 counts, 1.631 m, 5.351 ft, empty area', () => {
  const raw = bytes(FRAME_A);
  assert.equal(raw.length, 36);
  const decoded = decodeS50Payload(raw);
  assert.equal(decoded.checksumOk, true);
  assert.equal(decoded.rejected, false);
  assert.equal(crc16Xmodem(raw, 0, 34), 0x2fb5);
  assert.equal(raw[34] | (raw[35] << 8), 0x2fb5);
  assert.equal(decoded.counts, 16310);
  assert.equal(decoded.distance, 16310 * S50_DIST_SCALE_M);
  assert.ok(Math.abs(decoded.distance - 1.631) < 1e-12);
  assert.ok(Math.abs(decoded.distance / M_PER_FT - 5.351) < 0.001);
  assert.equal(decoded.mode, 0x05);
  assert.equal(decoded.flags, 0x0001);
  assert.equal(decoded.intermediate, true);
  assert.equal(decoded.final, false);
  assert.equal(decoded.kind, 'length');
  assert.equal(decoded.area, null);
  assert.equal(decoded.perimeter, null);
  assert.equal(decoded.side2, null);
  assert.equal(decoded.side1Counts, 16310);
  const row = readingFromDecoded(decoded, { id: 'a' });
  assert.equal(row.kind, 'length');
  assert.equal(row.value, decoded.distance);
});

test('area frame B is the final result: 3.009 m², sides, and perimeter, one history row', () => {
  const raw = bytes(FRAME_B);
  assert.equal(raw.length, 36);
  const decoded = decodeS50Payload(raw);
  assert.equal(decoded.checksumOk, true);
  assert.equal(crc16Xmodem(raw, 0, 34), 0x203c);
  assert.equal(decoded.counts, 18450);
  assert.ok(Math.abs(decoded.distance / M_PER_FT - 6.053) < 0.001);
  assert.equal(decoded.flags, 0x0080);
  assert.equal(decoded.final, true);
  assert.equal(decoded.kind, 'area');
  assert.equal(decoded.areaCounts, 3009);
  assert.equal(decoded.value, 3009 * S50_AREA_SCALE_M2);
  assert.ok(Math.abs(decoded.value - 3.009) < 1e-12);
  assert.ok(Math.abs(decoded.value / (M_PER_FT ** 2) - 32.389) < 0.001);
  assert.equal(decoded.perimeterCounts, 69520);
  assert.ok(Math.abs(decoded.perimeter - 6.952) < 1e-12);
  assert.ok(Math.abs(decoded.perimeter / M_PER_FT - 22.808) < 0.001);
  assert.equal(decoded.side2Counts, 18450);
  assert.equal(decoded.side1Counts, 16310);
  const row = readingFromDecoded(decoded, { id: 'b' });
  assert.equal(row.kind, 'area');
  assert.equal(row.side1, decoded.side1);
  assert.equal(row.side2, decoded.side2);
  assert.equal(row.perimeter, decoded.perimeter);
  const line = formatLiveReading(row, 'ft').line;
  assert.equal(line, `${formatArea(row.value, 'ft')} (${formatLength(row.side1, 'ft')} × ${formatLength(row.side2, 'ft')}, perimeter ${formatLength(row.perimeter, 'ft')})`);
  assert.match(line, /32\.389 ft²/);
  assert.match(line, /perimeter 22\.808 ft/);
});

test('a long frame split across two notifications reassembles once', () => {
  const raw = bytes(FRAME_B);
  const first = pushS50Bytes(new Uint8Array(0), raw.slice(0, 20));
  assert.equal(first.events.length, 0);
  assert.equal(first.buf.length, 20);
  const second = pushS50Bytes(first.buf, raw.slice(20));
  assert.equal(second.events.length, 1);
  assert.equal(second.events[0].rejected, false);
  assert.equal(second.events[0].frame.length, 36);
  assert.equal(second.events[0].decoded.areaCounts, 3009);
  assert.equal(second.buf.length, 0);
  const whole = pushS50Bytes(new Uint8Array(0), raw);
  assert.equal(whole.events.length, 1);
  assert.equal(whole.events[0].decoded.checksumOk, true);
});

test('a bad CRC is rejected and does not become a history row', () => {
  const raw = bytes(FRAME_B);
  raw[35] ^= 0xff;
  const decoded = decodeS50Payload(raw);
  assert.equal(decoded.checksumOk, false);
  assert.equal(decoded.rejected, true);
  assert.equal(readingFromDecoded(decoded), null);
  const got = pushS50Bytes(new Uint8Array(0), raw);
  assert.equal(got.events.length, 1);
  assert.equal(got.events[0].rejected, true);
});

test('an unknown mode keeps the distance and names the mode', () => {
  const body = new Uint8Array(20);
  body.set(new TextEncoder().encode('APP:DIST'));
  body[8] = 8;
  body[10] = 0x0e; body[11] = 0x56;
  body[15] = 7;
  body[16] = 0x80;
  const crc = crc16Xmodem(body, 0, 18);
  body[18] = crc & 0xff; body[19] = crc >> 8;
  const decoded = decodeS50Payload(body);
  assert.equal(decoded.checksumOk, true);
  assert.equal(decoded.counts, 22030);
  assert.equal(decoded.modeName, 'mode 7');
  assert.equal(decoded.kind, 'length');
  assert.match(formatLiveReading(readingFromDecoded(decoded, { id: 'm' }), 'm').line, /^mode 7 · /);
});

test('a final area frame fills length and width and does not add a third step', () => {
  const decoded = decodeS50Payload(bytes(FRAME_B));
  const session = startSession({ id: 'cap', roomName: 'Kitchen', template: 'rectangle' });
  const hit = applyAreaFrame(session, decoded, 1000);
  assert.equal(hit.action, 'filled');
  assert.equal(hit.session.steps[0].value, decoded.side1);
  assert.equal(hit.session.steps[1].value, decoded.side2);
  assert.equal(hit.session.steps.filter(s => s.value != null).length, 2);
  assert.equal(hit.session.index, 2);
  const again = applyAreaFrame(hit.session, decoded, 1500);
  assert.equal(again, null);
});
