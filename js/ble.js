// Mileseey S50 Bluetooth.
// The S50 is a Smart Life / Tuya meter. Its measurement frames are encrypted, and the first app
// that pairs it can lock other apps out. This module discovers and logs GATT traffic. It never
// writes a pairing or session key.

/** Adapter interface (see docs/BLUETOOTH.md):
 *  { id, name, match(device)->bool, optionalServices:[uuid], decode(serviceUuid, charUuid, DataView) -> {meters, mode?}|null } */
export const adapters = [];
export function registerAdapter(a) { if (!a?.id || typeof a.decode !== 'function') throw new Error('invalid adapter'); adapters.push(a); return a; }

/** Public Tuya / Smart Life GATT layouts. The S50 is in this generation (ImageMeter; FCC ID 2AEOGS50).
 *  Which of the two the S50 exposes was not confirmed on hardware here, so both services are requested.
 *  Characteristic UUIDs on FD50 use the Tuya base 00805f9b07d0, not the Bluetooth base 00805f9b34fb. */
export const S50_TRANSPORTS = [
  {
    id: 'tuya-a201',
    name: 'Tuya BLE classic (Smart Life)',
    service: '0000a201-0000-1000-8000-00805f9b34fb',
    notify: '00002b10-0000-1000-8000-00805f9b34fb',
    write: '00002b11-0000-1000-8000-00805f9b34fb',
  },
  {
    id: 'tuya-fd50',
    name: 'Tuya BLE FD50 (TuyaOS)',
    service: '0000fd50-0000-1000-8000-00805f9b34fb',
    write: '00000001-0000-1001-8001-00805f9b07d0',
    notify: '00000002-0000-1001-8001-00805f9b07d0',
    read: '00000003-0000-1001-8001-00805f9b07d0',
  },
];

const UART_CANDIDATES = [
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 style serial
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffb0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART
  '0000180a-0000-1000-8000-00805f9b34fb', // Device Information
  '0000180f-0000-1000-8000-00805f9b34fb', // Battery
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];

/** Services Web Bluetooth will actually expose. Anything omitted here is invisible after connect. */
export const CANDIDATE_SERVICES = [...UART_CANDIDATES, ...S50_TRANSPORTS.map(t => t.service)];

const SERVICE_NOTES = {
  '0000a201-0000-1000-8000-00805f9b34fb': 'Tuya BLE classic (Smart Life). Frames are encrypted.',
  '0000fd50-0000-1000-8000-00805f9b34fb': 'Tuya BLE FD50 (TuyaOS / Smart Life). Frames are encrypted.',
  '0000ffe0-0000-1000-8000-00805f9b34fb': 'Common serial bridge. Older meters use this; the S50 does not.',
  '0000fff0-0000-1000-8000-00805f9b34fb': 'Vendor serial-style service.',
  '0000ffb0-0000-1000-8000-00805f9b34fb': 'Vendor serial-style service.',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e': 'Nordic UART.',
  '0000180a-0000-1000-8000-00805f9b34fb': 'Device Information.',
  '0000180f-0000-1000-8000-00805f9b34fb': 'Battery.',
};

export const canonicalUuid = u => String(u || '').trim().toLowerCase();
export function serviceNote(uuid) { return SERVICE_NOTES[canonicalUuid(uuid)] || ''; }
export function isTuyaService(uuid) { return S50_TRANSPORTS.some(t => t.service === canonicalUuid(uuid)); }

const PROP_NAMES = ['broadcast', 'read', 'writeWithoutResponse', 'write', 'notify', 'indicate', 'authenticatedSignedWrites'];
export function characteristicProps(props) {
  if (!props) return [];
  return PROP_NAMES.filter(k => props[k] === true);
}

export const toHex = dv => Array.from(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), b => b.toString(16).padStart(2, '0')).join(' ');

/** Heuristic decodes for plaintext payloads. Tuya frames are encrypted, so these are not S50 distances. */
export function guessDecodes(dv) {
  const out = []; const n = dv.byteLength;
  const txt = new TextDecoder().decode(new Uint8Array(dv.buffer, dv.byteOffset, n)).replace(/[^\x20-\x7e]/g, '');
  const m = txt.match(/-?\d+\.\d+/); if (m) out.push({ how: 'ascii', value: +m[0] });
  for (let o = 0; o + 4 <= n; o++) { const f = dv.getFloat32(o, true); if (f > 0.01 && f < 200) out.push({ how: `f32le@${o}`, value: +f.toFixed(4) }); }
  for (let o = 0; o + 4 <= n; o++) { const u = dv.getUint32(o, true); if (u > 10 && u < 200000) out.push({ how: `u32le@${o} mm`, value: u / 1000 }); }
  for (let o = 0; o + 2 <= n; o++) { const u = dv.getUint16(o, true); if (u > 10 && u < 60000) out.push({ how: `u16le@${o} mm`, value: u / 1000 }); }
  return out.slice(0, 12);
}

export function currentBleEnv() {
  const nav = globalThis.navigator;
  const api = nav?.bluetooth;
  const ready = !!(api && typeof api.requestDevice === 'function');
  return { bluetooth: ready, bluetoothApi: ready ? api : null, secure: globalThis.isSecureContext !== false, userAgent: nav?.userAgent || '' };
}

/** Feature detection. Presence of navigator.bluetooth.requestDevice decides it, not the user agent.
 *  Bluefy on iOS reports an iPhone user agent and still provides the API. */
export function bleAvailability(env = currentBleEnv()) {
  if (env.secure === false) {
    return {
      supported: false,
      reason: 'insecure',
      title: 'Bluetooth needs a secure page',
      summary: 'This address is not a secure context, so the browser blocks Web Bluetooth even when the API exists.',
      details: 'Open MeasureLedger on localhost, or serve it with https. A phone opening http:// and a LAN address is not secure, including in Chrome.',
      steps: [],
      manual: 'Adding readings by hand, pasting notes, and importing CSV do not need Bluetooth.',
    };
  }
  if (!env.bluetooth) {
    return {
      supported: false,
      reason: 'unavailable',
      title: "This browser can't connect to Bluetooth",
      summary: 'Web Bluetooth is missing here, so the Mileseey S50 cannot connect. Safari, Chrome, and Firefox on iPhone and iPad do not include it, and Firefox on desktop does not either.',
      details: 'The meter will not appear and there is no permission prompt to allow. Nothing is failing silently — this browser cannot open a Bluetooth connection.',
      steps: [
        'On iPhone or iPad, install Bluefy (Web BLE Browser) and open this site there. Safari, Chrome, and Firefox on iOS cannot add Web Bluetooth.',
        'On Android, Windows, macOS, or ChromeOS, open this site in Chrome or Edge.',
        'Use https, or localhost. A page opened from a file on disk cannot use Bluetooth.',
      ],
      manual: 'You can keep working without the meter. Add readings by hand, paste notes, or import a CSV. The rest of MeasureLedger does not use Bluetooth.',
    };
  }
  return { supported: true, reason: 'ok', title: '', summary: '', details: '', steps: [], manual: '' };
}

export const bleSupported = () => bleAvailability().supported;

/** Chooser options. acceptAllDevices so a name prefix cannot hide an S50 that advertises as "Mileseey", "S50", or blank. */
export function deviceRequestOptions(extraServices = []) {
  const optionalServices = [...new Set([
    ...CANDIDATE_SERVICES,
    ...adapters.flatMap(a => a.optionalServices || []),
    ...extraServices,
  ].map(canonicalUuid))];
  return { acceptAllDevices: true, optionalServices };
}

export function explainBleError(err) {
  const name = err?.name || '';
  const raw = String(err?.message || err || '').trim();
  const low = raw.toLowerCase();
  const detail = (friendly) => {
    if (!raw || (friendly && friendly.includes(raw))) return friendly || raw;
    return friendly ? `${friendly} (${raw})` : raw;
  };
  if (name === 'NotFoundError' && /cancel|chooser/.test(low)) {
    return { code: 'cancelled', tone: 'info', message: 'No meter was selected. The device list was closed before a device was picked.' };
  }
  if (name === 'NotFoundError' && /adapter|not available|unavailable|turned off|powered off|disabled/.test(low)) {
    return { code: 'radio', tone: 'warn', message: detail('Bluetooth is turned off, or this computer has no Bluetooth adapter. Turn Bluetooth on and try again.') };
  }
  if (name === 'NotFoundError') {
    return { code: 'cancelled', tone: 'info', message: detail('No meter was selected. If you closed the list, open it again and pick the laser. If Bluetooth is off, turn it on first.') };
  }
  if (name === 'NotAllowedError') {
    return { code: 'cancelled', tone: 'warn', message: detail('Bluetooth permission was blocked. Allow Bluetooth for this site in the browser settings, then try again.') };
  }
  if (name === 'SecurityError' && /gesture|user activation|user gesture/.test(low)) {
    return { code: 'gesture', tone: 'warn', message: 'The browser blocked the device list because the request did not start from a tap. Press Scan & connect again.' };
  }
  if (name === 'SecurityError') {
    return { code: 'insecure', tone: 'warn', message: detail('Bluetooth was blocked because this page is not a secure context. Open it on localhost or over https.') };
  }
  if (name === 'NotSupportedError') {
    const summary = bleAvailability().summary;
    return { code: 'unsupported', tone: 'error', message: detail(summary || 'Web Bluetooth is not supported in this browser.') };
  }
  if (name === 'NetworkError' || name === 'InvalidStateError') {
    return { code: 'gatt', tone: 'error', message: detail('Could not connect to the meter, or the link dropped. Move closer, keep the laser on, and close Smart Life — the S50 accepts only one Bluetooth connection.') };
  }
  if (name === 'AbortError') {
    return { code: 'cancelled', tone: 'info', message: 'The Bluetooth request was cancelled.' };
  }
  return { code: 'unknown', tone: 'error', message: detail('Something went wrong talking to Bluetooth.') || 'Something went wrong talking to Bluetooth.' };
}

const TUYA_NOTICE = 'This meter is speaking Smart Life / Tuya Bluetooth. Measurement frames are encrypted with a pairing key. MeasureLedger will not send a pairing command: on some Mileseey models the first pairing is permanent and Smart Life will no longer accept the laser. Enter readings by hand, or paste them from Smart Life.';

async function discoverServices(gatt, log) {
  const services = [...await gatt.getPrimaryServices()];
  if (services.length) return services;
  for (const uuid of S50_TRANSPORTS.map(t => t.service)) {
    try { services.push(await gatt.getPrimaryService(uuid)); }
    catch (e) {
      if (e?.name === 'SecurityError') log({ t: 'error', msg: explainBleError(e).message });
    }
  }
  return services;
}

/** Connect and log GATT traffic. Call this directly from a click or tap — do not await anything first.
 *  env is injectable for tests; the page should omit it. */
export async function scan(log = () => {}, env = currentBleEnv()) {
  const avail = bleAvailability(env);
  if (!avail.supported) {
    const err = new Error(avail.summary || avail.title);
    err.name = avail.reason === 'insecure' ? 'SecurityError' : 'NotSupportedError';
    err.code = avail.reason;
    throw err;
  }
  const options = deviceRequestOptions();
  log({ t: 'request', acceptAllDevices: true, optionalServices: options.optionalServices });
  const dev = await env.bluetoothApi.requestDevice(options);
  log({ t: 'device', name: dev.name || '', id: dev.id });
  dev.addEventListener?.('gattserverdisconnected', () => log({
    t: 'disconnected',
    msg: 'The meter disconnected. It keeps only one Bluetooth connection. Close Smart Life if it is open, then connect again.',
  }));
  const gatt = await dev.gatt.connect();
  const services = await discoverServices(gatt, log);
  if (!services.length) {
    log({ t: 'notice', msg: 'The connection opened, but no GATT services were returned. Web Bluetooth only exposes services named before connecting. Both public Tuya service UUIDs were requested. If this stays empty, the link dropped during discovery — move closer and try again.' });
  }
  let sawTuya = false;
  for (const s of services) {
    const note = serviceNote(s.uuid);
    log({ t: 'service', uuid: s.uuid, note });
    if (isTuyaService(s.uuid)) sawTuya = true;
    let chars = [];
    try { chars = await s.getCharacteristics(); }
    catch (e) { log({ t: 'error', msg: `Could not list characteristics on ${s.uuid}: ${e.message}` }); continue; }
    for (const c of chars) {
      const props = characteristicProps(c.properties);
      log({ t: 'char', service: s.uuid, uuid: c.uuid, props: props.join(',') });
      if (c.properties?.read) {
        try { const v = await c.readValue(); log({ t: 'read', uuid: c.uuid, hex: toHex(v) }); }
        catch (e) { log({ t: 'error', msg: `Could not read ${c.uuid}: ${e.message}` }); }
      }
      if (c.properties?.notify || c.properties?.indicate) {
        try {
          await c.startNotifications();
          c.addEventListener('characteristicvaluechanged', e => {
            const dv = e.target.value;
            const hit = adapters.map(a => a.match?.(dev) && a.decode(s.uuid, c.uuid, dv)).find(Boolean);
            log({ t: 'notify', service: s.uuid, uuid: c.uuid, hex: toHex(dv), guesses: guessDecodes(dv), decoded: hit || null });
          });
          log({ t: 'subscribed', uuid: c.uuid });
        } catch (e) { log({ t: 'error', msg: `Could not subscribe to ${c.uuid}: ${e.message}` }); }
      }
    }
  }
  if (sawTuya) log({ t: 'notice', msg: TUYA_NOTICE });
  return { device: dev, disconnect: () => dev.gatt.disconnect() };
}
