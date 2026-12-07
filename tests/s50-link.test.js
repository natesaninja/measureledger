import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createS50Link, routeMeterReading, statusLabel } from '../js/s50-link.js';
import { emptyLive, pushReading } from '../js/live.js';

function harness() {
  const sessions = [];
  let scanCalls = 0;
  const link = createS50Link({
    scan(onEvent) {
      scanCalls++;
      const listeners = [onEvent];
      const device = {
        name: 'S50_M54585', id: 'abc',
        gatt: { disconnect() { onEvent({ t: 'disconnected', step: 'gattserverdisconnected', name: device.name, id: device.id }); } },
      };
      const session = {
        device,
        disconnect: () => device.gatt.disconnect(),
        notify(decoded) { for (const fn of listeners) fn({ t: 'notify', decoded, hex: '0e 56', name: device.name, id: device.id }); },
        listenerCount: () => listeners.length,
      };
      sessions.push(session);
      onEvent({ t: 'device', name: device.name, id: device.id });
      return session;
    },
    explain: e => ({ message: e.message, code: e.code }),
  });
  return { link, sessions, scanCalls: () => scanCalls };
}

test('one connect stays up across screens and a drop updates every screen', async () => {
  const { link, sessions, scanCalls } = harness();
  const open = () => link.state();
  await link.connect('s50');
  assert.equal(statusLabel(open()), 'Connected to S50_M54585');
  assert.equal(open().phase, 'connected');
  for (const screen of ['lab', 'live', 'capture', 'live', 'lab']) assert.equal(statusLabel(open()), 'Connected to S50_M54585', screen);
  assert.equal(scanCalls(), 1);
  assert.equal(sessions[0].listenerCount(), 1);
  assert.equal(link.subscriberCount(), 0);
  sessions[0].device.gatt.disconnect();
  assert.equal(statusLabel(open()), 'Disconnected');
  assert.equal(link.state().name, 'S50_M54585');
  link.disconnect();
  assert.equal(statusLabel(link.state()), 'Disconnected');
});

test('a second screen does not add a notification listener, and a replaced connection ignores the old one', async () => {
  const { link, sessions, scanCalls } = harness();
  const seen = [];
  link.subscribe(e => { if (e.t === 'notify') seen.push(e.decoded.value); });
  await link.connect('s50');
  for (let i = 0; i < 5; i++) link.state();
  sessions[0].notify({ value: 2.203, counts: 22030 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0], 2.203);
  assert.equal(link.subscriberCount(), 1);
  assert.equal(sessions[0].listenerCount(), 1);
  await link.connect('s50');
  assert.equal(scanCalls(), 2);
  sessions[0].notify({ value: 9 });
  sessions[1].notify({ value: 1.5 });
  assert.deepEqual(seen, [2.203, 1.5]);
  assert.equal(sessions[1].listenerCount(), 1);
});

test('readings go to room capture while one is active, and to Live history otherwise', () => {
  const row = { value: 2.203, counts: 22030 };
  let captured = 0;
  let routed = routeMeterReading(row, { captureActive: false, history: emptyLive(), push: pushReading, onCapture: () => captured++ });
  assert.equal(routed.dest, 'history');
  assert.equal(routed.history.readings.length, 1);
  assert.equal(routed.history.readings[0].counts, 22030);
  assert.equal(captured, 0);
  routed = routeMeterReading(row, { captureActive: true, history: routed.history, push: pushReading, onCapture: () => captured++ });
  assert.equal(routed.dest, 'capture');
  assert.equal(routed.history.readings.length, 1);
  assert.equal(captured, 1);
  assert.equal(routeMeterReading({ value: null }, { captureActive: false, history: emptyLive() }).dest, 'drop');
});

test('the app opens the meter from one place', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const link = readFileSync(new URL('../js/s50-link.js', import.meta.url), 'utf8');
  assert.equal((app.match(/await scan\(/g) || []).length, 0);
  assert.equal((app.match(/requestDevice\s*\(/g) || []).length, 0);
  assert.equal((app.match(/meter\.subscribe\(/g) || []).length, 1);
  assert.equal((app.match(/createS50Link\(/g) || []).length, 1);
  assert.doesNotMatch(link, /writeValue|startNotifications|F000FFC0/);
});
