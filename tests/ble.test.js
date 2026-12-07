import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bleAvailability, characteristicProps, deviceRequestOptions, explainBleError, scan, serviceNote, S50_TRANSPORTS,
} from '../js/ble.js';

const fail = (name, message) => Object.assign(new Error(message), { name });

test('feature detection follows the Web Bluetooth API, not the user agent', () => {
  const missing = bleAvailability({ bluetooth: false, secure: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
  assert.equal(missing.supported, false);
  assert.equal(missing.reason, 'unavailable');
  assert.match(missing.summary, /Web Bluetooth/);
  assert.match(missing.summary, /iPhone/);
  assert.match(missing.summary, /Firefox on desktop/);
  assert.match(missing.steps.join('\n'), /Bluefy/);
  assert.match(missing.steps.join('\n'), /Chrome or Edge/);
  assert.match(missing.manual, /by hand/);

  const bluefy = bleAvailability({ bluetooth: true, secure: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Bluefy' });
  assert.equal(bluefy.supported, true);
  assert.equal(bluefy.reason, 'ok');

  const insecure = bleAvailability({ bluetooth: true, secure: false, userAgent: 'Chrome' });
  assert.equal(insecure.supported, false);
  assert.equal(insecure.reason, 'insecure');
  assert.match(insecure.summary, /secure context/);
});

test('chooser options are wide enough for an S50 and name the Tuya services', () => {
  const opt = deviceRequestOptions();
  assert.equal(opt.acceptAllDevices, true);
  assert.equal(opt.filters, undefined);
  assert.equal('namePrefix' in opt, false);
  const a201 = S50_TRANSPORTS.find(t => t.id === 'tuya-a201');
  const fd50 = S50_TRANSPORTS.find(t => t.id === 'tuya-fd50');
  assert.equal(a201.service, '0000a201-0000-1000-8000-00805f9b34fb');
  assert.equal(a201.notify, '00002b10-0000-1000-8000-00805f9b34fb');
  assert.equal(a201.write, '00002b11-0000-1000-8000-00805f9b34fb');
  assert.equal(fd50.service, '0000fd50-0000-1000-8000-00805f9b34fb');
  assert.equal(fd50.write, '00000001-0000-1001-8001-00805f9b07d0');
  assert.equal(fd50.notify, '00000002-0000-1001-8001-00805f9b07d0');
  assert.equal(fd50.read, '00000003-0000-1001-8001-00805f9b07d0');
  assert.ok(opt.optionalServices.includes(a201.service));
  assert.ok(opt.optionalServices.includes(fd50.service));
  assert.match(serviceNote(fd50.service), /FD50/);
  assert.match(serviceNote(a201.service), /classic/);
});

test('Bluetooth errors become specific messages', () => {
  const cancel = explainBleError(fail('NotFoundError', 'User cancelled the requestDevice() chooser.'));
  assert.equal(cancel.code, 'cancelled');
  assert.match(cancel.message, /No meter was selected/);
  assert.equal(cancel.message.includes('User cancelled'), false);

  const radio = explainBleError(fail('NotFoundError', 'Bluetooth adapter not available.'));
  assert.equal(radio.code, 'radio');
  assert.match(radio.message, /turned off/);

  const gatt = explainBleError(fail('NetworkError', 'Connection attempt failed.'));
  assert.equal(gatt.code, 'gatt');
  assert.match(gatt.message, /one Bluetooth connection/);
  assert.match(gatt.message, /Connection attempt failed/);

  const gesture = explainBleError(fail('SecurityError', 'Must be handling a user gesture to show a permission request.'));
  assert.equal(gesture.code, 'gesture');

  const blocked = explainBleError(fail('SecurityError', 'Access to the Web Bluetooth API is denied from contexts that are not secure.'));
  assert.equal(blocked.code, 'insecure');

  const unsupported = explainBleError(fail('NotSupportedError', 'Web Bluetooth is not supported here.'));
  assert.equal(unsupported.code, 'unsupported');
  assert.match(unsupported.message, /not supported/);
});

test('scan requests every device, surfaces GATT failure, and does not write a pairing key', async () => {
  const writes = [];
  let requested;
  const envFor = (requestDevice) => ({ bluetooth: true, secure: true, userAgent: 'iPhone', bluetoothApi: { requestDevice } });

  await assert.rejects(
    () => scan(() => {}, envFor(async (opts) => { requested = opts; throw fail('NotFoundError', 'User cancelled the requestDevice() chooser.'); })),
    e => explainBleError(e).code === 'cancelled',
  );
  assert.equal(requested.acceptAllDevices, true);
  assert.ok(requested.optionalServices.includes('0000fd50-0000-1000-8000-00805f9b34fb'));

  await assert.rejects(
    () => scan(() => {}, envFor(async () => { throw fail('NotFoundError', 'Bluetooth adapter not available.'); })),
    e => explainBleError(e).code === 'radio',
  );

  await assert.rejects(
    () => scan(() => {}, envFor(async () => ({
      name: 'Mileseey S50', id: 'x', addEventListener() {},
      gatt: { connect: async () => { throw fail('NetworkError', 'Connection attempt failed.'); } },
    }))),
    e => explainBleError(e).code === 'gatt',
  );

  await assert.rejects(
    () => scan(() => {}, { bluetooth: false, secure: true, bluetoothApi: { requestDevice() { throw new Error('should not be called'); } } }),
    e => e.name === 'NotSupportedError' && /Web Bluetooth/.test(e.message),
  );

  const log = [];
  const notifyChar = {
    uuid: '00000002-0000-1001-8001-00805f9b07d0',
    properties: { read: true, notify: true, write: true, writeWithoutResponse: true },
    readValue: async () => new DataView(new Uint8Array([1, 2, 3]).buffer),
    writeValue: async () => { writes.push('write'); },
    startNotifications: async () => {},
    addEventListener() {},
  };
  const session = await scan(e => log.push(e), envFor(async (opts) => {
    requested = opts;
    return {
      name: 'Mileseey S50', id: 's50', addEventListener() {},
      gatt: {
        connect: async () => ({
          getPrimaryServices: async () => [],
          getPrimaryService: async (uuid) => {
            if (uuid !== '0000fd50-0000-1000-8000-00805f9b34fb') throw fail('NotFoundError', 'no service');
            return { uuid, getCharacteristics: async () => [notifyChar] };
          },
          disconnect() {},
        }),
        disconnect() { writes.push('disconnect'); },
      },
    };
  }));
  assert.equal(writes.length, 0);
  assert.ok(log.some(e => e.t === 'subscribed' && e.uuid === notifyChar.uuid));
  assert.ok(log.some(e => e.t === 'read' && e.hex === '01 02 03'));
  assert.ok(log.some(e => e.t === 'notice' && /will not send a pairing command/.test(e.msg)));
  assert.equal(characteristicProps(notifyChar.properties).join(','), 'read,writeWithoutResponse,write,notify');
  session.disconnect();
  assert.deepEqual(writes, ['disconnect']);
});
