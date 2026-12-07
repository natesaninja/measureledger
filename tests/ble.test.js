import test from 'node:test';
import assert from 'node:assert/strict';
import {
  anchorDownloadWorks, bleAvailability, bleErrorFacts, bleErrorRecord, bleLogDocument, canonicalUuid,
  characteristicProps, compactLogEntry, copyLogText, decodeS50Payload, deviceRequestOptions, explainBleError,
  formatLogLines, isBluefy, isOadService, scan, serviceNote, shareLogText, S50_FIND_TIPS, S50_NAME_PREFIXES,
  S50_DIST_SCALE_M, S50_TRANSPORTS, TUYA_COMPANY_ID, writeFff2, crc16Xmodem,
} from '../js/ble.js';
import { APP_VERSION } from '../js/version.js';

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

  const bluefyCancel = explainBleError(2);
  assert.equal(bluefyCancel.code, 'cancelled');
  assert.match(bluefyCancel.message, /code 2/);
  assert.match(bluefyCancel.message, /closed with nothing selected/);
  const rec = bleErrorRecord(2, 'requestDevice', null);
  assert.equal(rec.step, 'requestDevice');
  assert.equal(rec.name, '');
  assert.equal(rec.message, '2');
  assert.equal(rec.code, 2);
  assert.match(rec.msg, /step: requestDevice/);
  assert.match(rec.msg, /name: \(none\)/);
  assert.match(rec.msg, /code: 2/);
  const named = bleErrorRecord(fail('NetworkError', 'Connection attempt failed.'), 'gatt.connect', { name: 'Mileseey S50', id: 'abc' });
  assert.equal(named.step, 'gatt.connect');
  assert.equal(named.name, 'NetworkError');
  assert.equal(named.message, 'Connection attempt failed.');
  assert.match(named.msg, /device: Mileseey S50 \(abc\)/);
  assert.deepEqual(bleErrorFacts(2), { name: '', message: '2', code: 2 });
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
          getPrimaryServices: async () => [{ uuid: '0000fd50-0000-1000-8000-00805f9b34fb', getCharacteristics: async () => [notifyChar] }],
          getPrimaryService: async () => { throw new Error('must not probe a service the device did not return'); },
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
  assert.ok(log.some(e => e.t === 'connected' && e.step === 'gatt.connect' && e.name === 'Mileseey S50'));
  assert.ok(log.some(e => e.t === 'services' && e.step === 'getPrimaryServices' && e.count === 1));
  const svc = log.find(e => e.t === 'service' && e.uuid === '0000fd50-0000-1000-8000-00805f9b34fb');
  assert.equal(svc.characteristics[0].props.join(','), 'read,writeWithoutResponse,write,notify');
  assert.equal(log.some(e => e.step === 'getPrimaryService'), false);
  assert.equal(log.some(e => e.t === 'char' && /writeValue/.test(JSON.stringify(e)) && e.step === 'writeValue'), false);
});

test('Find my S50 filters are OR-ed, and Bluefy skips manufacturerData', async () => {
  assert.equal(TUYA_COMPANY_ID, 0x07d0);
  assert.ok(S50_NAME_PREFIXES.includes('Mileseey') && S50_NAME_PREFIXES.includes('S50') && S50_NAME_PREFIXES.includes('MS'));
  assert.match(S50_FIND_TIPS.join('\n'), /meter off/);
  assert.match(S50_FIND_TIPS.join('\n'), /one connection/);
  assert.ok(S50_NAME_PREFIXES.includes('S50_'));
  const wide = deviceRequestOptions();
  assert.equal(wide.acceptAllDevices, true);
  assert.equal(wide.filters, undefined);
  const narrow = deviceRequestOptions({ mode: 's50', includeManufacturerData: true });
  assert.equal(narrow.acceptAllDevices, undefined);
  for (const f of narrow.filters) assert.equal(Object.keys(f).length, 1);
  assert.ok(narrow.filters.some(f => f.services?.[0] === '0000a201-0000-1000-8000-00805f9b34fb'));
  assert.ok(narrow.filters.some(f => f.services?.[0] === '0000fd50-0000-1000-8000-00805f9b34fb'));
  assert.ok(narrow.filters.some(f => f.namePrefix === 'Mileseey'));
  assert.ok(narrow.filters.some(f => f.namePrefix === 'S50'));
  assert.ok(narrow.filters.some(f => f.namePrefix === 'MS'));
  assert.equal(narrow.filters.find(f => f.manufacturerData).manufacturerData[0].companyIdentifier, 0x07d0);
  assert.equal(narrow.filters[0].services[0], '0000fff0-0000-1000-8000-00805f9b34fb');
  assert.ok(narrow.filters.some(f => f.namePrefix === 'S50_'));
  assert.ok(narrow.optionalServices.includes('0000fff0-0000-1000-8000-00805f9b34fb'));
  assert.equal(isBluefy({ userAgent: 'Mozilla/5.0 (iPhone) Bluefy/3.9' }), true);
  assert.equal(isBluefy({ userAgent: 'Chrome' }), false);

  const bluefyOpts = [];
  const bluefyLog = [];
  await assert.rejects(() => scan(e => bluefyLog.push(e), {
    bluetooth: true, secure: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Bluefy',
    bluetoothApi: { requestDevice: async (opts) => { bluefyOpts.push(opts); throw 2; } },
  }, 's50'), e => e.bleLogged === true && e.step === 'requestDevice' && e.code === 2);
  assert.equal(bluefyOpts.length, 1);
  assert.equal(bluefyOpts[0].filters.some(f => f.manufacturerData), false);
  assert.ok(bluefyLog.some(e => e.t === 'notice' && /manufacturerData/.test(e.msg)));
  assert.equal(bluefyLog.some(e => e.retry), false);
  const err = bluefyLog.find(e => e.t === 'error');
  assert.equal(err.step, 'requestDevice');
  assert.equal(err.code, 2);
  assert.equal(err.message, '2');

  const seen = [];
  const chromeLog = [];
  await assert.rejects(() => scan(e => chromeLog.push(e), {
    bluetooth: true, secure: true, userAgent: 'Chrome',
    bluetoothApi: {
      requestDevice: async (opts) => {
        seen.push(opts);
        if (seen.length === 1) throw Object.assign(new Error('manufacturerData filter is not supported'), { name: 'TypeError' });
        throw 2;
      },
    },
  }, 's50'));
  assert.equal(seen.length, 2);
  assert.ok(seen[0].filters.some(f => f.manufacturerData));
  assert.equal(seen[1].filters.some(f => f.manufacturerData), false);
  assert.ok(chromeLog.some(e => e.retry === true));
  assert.ok(chromeLog.some(e => e.t === 'error' && e.name === 'TypeError' && e.step === 'requestDevice'));
});

test('S50 discovery uses only returned services, skips OAD, and does not write', async () => {
  const writes = [];
  const subs = [];
  const probes = [];
  const log = [];
  const version = new DataView(new TextEncoder().encode('V9.0.1').buffer);
  const session = await scan(e => log.push(e), {
    bluetooth: true, secure: true, userAgent: 'Bluefy',
    bluetoothApi: {
      requestDevice: async () => ({
        name: 'S50_M54585', id: 'dev', addEventListener() {},
        gatt: {
          connect: async () => ({
            getPrimaryServices: async () => [
              { uuid: 'FFF0', getCharacteristics: async () => [
                { uuid: 'FFF1', properties: { notify: true }, startNotifications: async () => { subs.push('FFF1'); }, addEventListener() {}, writeValue: async () => { writes.push('fff1'); } },
                { uuid: 'FFF2', properties: { read: true, write: true, writeWithoutResponse: true }, readValue: async () => version, writeValue: async () => { writes.push('fff2'); }, writeValueWithoutResponse: async () => { writes.push('fff2w'); }, addEventListener() {} },
              ] },
              { uuid: 'F000FFC0-0451-4000-B000-000000000000', getCharacteristics: async () => [
                { uuid: 'F000FFC1-0451-4000-B000-000000000000', properties: { notify: true, write: true }, startNotifications: async () => { subs.push('FFC1'); }, writeValue: async () => { writes.push('oad'); }, addEventListener() {} },
                { uuid: 'F000FFC2-0451-4000-B000-000000000000', properties: { notify: true, write: true }, startNotifications: async () => { subs.push('FFC2'); }, writeValue: async () => { writes.push('oad2'); }, addEventListener() {} },
              ] },
            ],
            getPrimaryService: async (uuid) => { probes.push(uuid); throw new Error('probed'); },
            disconnect() {},
          }),
          disconnect() {},
        },
      }),
    },
  });
  assert.deepEqual(probes, []);
  assert.deepEqual(subs, ['FFF1']);
  assert.deepEqual(writes, []);
  assert.ok(log.some(e => e.t === 'read' && e.ascii === 'V9.0.1'));
  assert.ok(log.some(e => e.step === 'oad-skip'));
  assert.equal(canonicalUuid('FFF0'), '0000fff0-0000-1000-8000-00805f9b34fb');
  assert.equal(isOadService('F000FFC0-0451-4000-B000-000000000000'), true);
  const skipped = await writeFff2(session.fff2, null, e => log.push(e), { name: 'S50_M54585', id: 'dev' });
  assert.equal(skipped.sent, false);
  assert.equal(writes.length, 0);
  assert.ok(log.some(e => /Nothing was written/.test(e.msg)));
  await assert.rejects(() => writeFff2({ uuid: 'F000FFC1-0451-4000-B000-000000000000', writeValue: async () => { writes.push('oad'); } }, [1], () => {}), /OAD|FFF2/);
  assert.deepEqual(writes, []);
  const frame = new Uint8Array([0x00, 0xff, 0x01, 0x44, ...new TextEncoder().encode('000000002.823m'), 0x17]);
  const reading = decodeS50Payload(new DataView(frame.buffer));
  assert.equal(reading.how, 'fff1-frame');
  assert.equal(reading.kind, 'length');
  assert.ok(Math.abs(reading.value - 2.823) < 1e-9);
  const ftin = decodeS50Payload(new DataView(Uint8Array.from([0x00, 0xff, 0x01, 0x44, ...new TextEncoder().encode('000000002ft06in'), 0x17]).buffer));
  assert.ok(Math.abs(ftin.value - (2 + 6 / 12) * 0.3048) < 1e-9);
  assert.equal(decodeS50Payload(new DataView(new TextEncoder().encode('V9.0.1').buffer)), null);
  assert.equal(decodeS50Payload(new DataView(new TextEncoder().encode('12.5m').buffer)).kind, 'length');
  assert.equal(explainBleError(2, 'getPrimaryService').code, 'gatt');
  assert.equal(explainBleError(2).code, 'cancelled');
});

test('APP:DIST frames from the S50', () => {
  const hexes = [
    '41 50 50 3a 44 49 53 54 08 00 14 64 00 00 00 00 80 00 8e 07',
    '41 50 50 3a 44 49 53 54 08 00 2c 65 00 00 00 00 80 00 e9 e7',
    '41 50 50 3a 44 49 53 54 08 00 3e 67 00 00 00 00 80 00 18 35',
    '41 50 50 3a 44 49 53 54 08 00 fc 67 00 00 00 00 80 00 ef b1',
    '41 50 50 3a 44 49 53 54 08 00 10 72 00 00 00 00 80 00 bd 9e',
    '41 50 50 3a 44 49 53 54 08 00 a4 88 00 00 00 00 80 00 5b f6',
  ];
  const counts = [25620, 25900, 26430, 26620, 29200, 34980];
  assert.equal(S50_DIST_SCALE_M, 1e-4);
  hexes.forEach((hex, i) => {
    const bytes = Uint8Array.from(hex.split(' ').map(h => parseInt(h, 16)));
    const decoded = decodeS50Payload(new DataView(bytes.buffer));
    assert.equal(decoded.tag, 'APP:DIST');
    assert.equal(decoded.kind, 'length');
    assert.equal(decoded.counts, counts[i]);
    assert.equal(decoded.checksum, 'CRC-16/XMODEM');
    assert.equal(decoded.checksumOk, true);
    assert.ok(Math.abs(decoded.value - counts[i] * S50_DIST_SCALE_M) < 1e-12);
    assert.equal(crc16Xmodem(bytes, 0, 18), bytes[18] | (bytes[19] << 8));
  });
  const bad = Uint8Array.from(hexes[0].split(' ').map(h => parseInt(h, 16)));
  bad[18] ^= 0xff;
  const still = decodeS50Payload(new DataView(bad.buffer));
  assert.equal(still.checksumOk, false);
  assert.equal(still.counts, 25620);
  const other = Uint8Array.from([0x41, 0x50, 0x50, 0x3a, 0x41, 0x4e, 0x47, 0x4c, 0x00]);
  const unknown = decodeS50Payload(new DataView(other.buffer));
  assert.equal(unknown.unknown, true);
  assert.equal(unknown.tag, 'APP:ANGL');
  assert.equal(unknown.value, null);
});

test('log export: compact view, copy, share, and Bluefy downloads', async () => {
  const services = [
    '0000ffe0-0000-1000-8000-00805f9b34fb', '0000fff0-0000-1000-8000-00805f9b34fb', '0000ffb0-0000-1000-8000-00805f9b34fb',
    '6e400001-b5a3-f393-e0a9-e50e24dcca9e', '0000180a-0000-1000-8000-00805f9b34fb', '0000180f-0000-1000-8000-00805f9b34fb',
    '0000fee7-0000-1000-8000-00805f9b34fb', '0000ae30-0000-1000-8000-00805f9b34fb',
    '0000a201-0000-1000-8000-00805f9b34fb', '0000fd50-0000-1000-8000-00805f9b34fb',
  ];
  const entry = { at: '2026-12-07T17:37:55.000Z', t: 'request', acceptAllDevices: true, optionalServices: services };
  const compact = compactLogEntry(entry);
  assert.equal(compact.optionalServices, '10 services: ffe0, fff0, ffb0, nus, 180a, 180f, fee7, ae30, a201, fd50');
  assert.equal(entry.optionalServices.length, 10);
  const lines = formatLogLines([entry], { compact: true, time: () => '12:37:55 PM' });
  assert.match(lines, /^12:37:55 PM request /);
  assert.equal(lines.includes('0000ffe0-0000-1000-8000-00805f9b34fb'), false);
  assert.match(formatLogLines([entry], { compact: false, time: () => '12:37:55 PM' }), /0000fd50-0000-1000-8000-00805f9b34fb/);
  const doc = bleLogDocument([entry]);
  const parsed = JSON.parse(doc);
  assert.equal(parsed[0].t, 'version');
  assert.equal(parsed[0].app, 'MeasureLedger');
  assert.equal(parsed[0].version, APP_VERSION);
  assert.equal(parsed[1].t, 'request');
  assert.match(doc, /0000a201-0000-1000-8000-00805f9b34fb/);
  assert.equal(anchorDownloadWorks('Mozilla/5.0 Chrome'), true);
  assert.equal(anchorDownloadWorks('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Bluefy'), false);
  assert.equal(anchorDownloadWorks('Mozilla/5.0 (iPad)'), false);

  const copied = [];
  const clip = await copyLogText('hello', { navigator: { clipboard: { writeText: async t => { copied.push(t); } } } });
  assert.deepEqual(clip, { ok: true, via: 'clipboard' });
  assert.deepEqual(copied, ['hello']);

  let selected = false;
  const docEnv = {
    body: { appendChild() {}, },
    createElement() {
      return { value: '', style: {}, setAttribute() {}, focus() {}, select() { selected = true; }, remove() {} };
    },
    execCommand(cmd) { return cmd === 'copy'; },
  };
  const fallback = await copyLogText('via-old', { navigator: { clipboard: { writeText: async () => { throw new Error('denied'); } } }, document: docEnv });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.via, 'execCommand');
  assert.equal(selected, true);
  const neither = await copyLogText('x', { navigator: {}, document: {} });
  assert.equal(neither.ok, false);

  class FakeFile { constructor(bits, name, opts) { this.bits = bits; this.name = name; this.opts = opts; } }
  const shared = [];
  const fileShare = await shareLogText('log body', 'ble-log_2026-12-07.txt', {
    File: FakeFile,
    navigator: {
      canShare(data) { return Array.isArray(data.files) && data.files[0].name.endsWith('.txt'); },
      share: async data => { shared.push(data); },
    },
  });
  assert.equal(fileShare.via, 'file');
  assert.equal(shared[0].files[0].name, 'ble-log_2026-12-07.txt');
  assert.equal(shared[0].text, 'log body');
  const textShare = await shareLogText('log body', 'ble-log.txt', {
    navigator: { canShare: () => false, share: async data => { shared.push(data); } },
  });
  assert.equal(textShare.via, 'text');
  assert.equal(shared[1].text, 'log body');
  const cancelled = await shareLogText('log body', 'ble-log.txt', {
    navigator: { share: async () => { throw Object.assign(new Error('abort'), { name: 'AbortError' }); } },
  });
  assert.equal(cancelled.error, 'cancelled');
  assert.equal(cancelled.ok, false);
  const missing = await shareLogText('log body', 'ble-log.txt', { navigator: {} });
  assert.equal(missing.error, 'share-unavailable');
});
