import { APP_VERSION } from './version.js';

// Mileseey S50 Bluetooth. FFF0 serial, FFF1 APP:DIST notifications.
// Never write the TI OAD firmware service.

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
  '0000fff0-0000-1000-8000-00805f9b34fb': 'S50 serial port. FFF1 notifies, FFF2 is version/write.',
  '0000ffb0-0000-1000-8000-00805f9b34fb': 'Vendor serial-style service.',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e': 'Nordic UART.',
  '0000180a-0000-1000-8000-00805f9b34fb': 'Device Information.',
  '0000180f-0000-1000-8000-00805f9b34fb': 'Battery.',
};

/** Bluetooth SIG company id for Tuya. Web Bluetooth's manufacturerData filter takes this number, not the on-air byte order. */
export const TUYA_COMPANY_ID = 0x07d0;

/** Nathan's meter advertises as S50_M54585 and speaks this serial service, not Tuya. */
export const S50_FFF0 = '0000fff0-0000-1000-8000-00805f9b34fb';
export const S50_FFF1 = '0000fff1-0000-1000-8000-00805f9b34fb';
export const S50_FFF2 = '0000fff2-0000-1000-8000-00805f9b34fb';
/** Texas Instruments OAD (over-the-air download). Company id 0x0451. Writing here can brick the meter. */
export const OAD_SERVICE = 'f000ffc0-0451-4000-b000-000000000000';

/** namePrefix is case-sensitive. S50_ matches the name captured on the real meter. */
export const S50_NAME_PREFIXES = ['S50_', 'S50', 's50', 'Mileseey', 'MILESEEY', 'MiLESEEY', 'MS'];

export const S50_FIND_TIPS = [
  'Turn the meter on and wait until the Bluetooth icon is showing on its screen.',
  'Close any other app connected to the meter. It keeps only one connection. Smart Life cannot pair with this unit.',
  'Find my S50 lists devices advertising service FFF0, or whose name starts with S50_, S50, Mileseey, or MS. Chrome and Edge also match Tuya manufacturer id 0x07D0. Bluefy does not apply manufacturerData filters, so that check is skipped there.',
  'Rows are often unnamed in Bluefy. Open the list once with the meter off and once with it on. The row that shows up only when the meter is on is the S50.',
  'Show all devices is the wide list, for when the meter is not in the short one.',
];

/** Lowercase, and expand Bluefy's short forms (FFF0) onto the Bluetooth base UUID. */
export function canonicalUuid(u) {
  const s = String(u || '').trim().toLowerCase();
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}-0000-1000-8000-00805f9b34fb`;
  if (/^[0-9a-f]{8}$/.test(s)) return `${s}-0000-1000-8000-00805f9b34fb`;
  return s;
}
export const isOadService = u => canonicalUuid(u) === OAD_SERVICE;
export const isS50SerialService = u => canonicalUuid(u) === S50_FFF0;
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

/** Bluefy's user agent contains "Bluefy". Published clients (Joy-Con demo, SmartParks) report that manufacturerData filters match nothing there. */
export function isBluefy(env = currentBleEnv()) {
  return /Bluefy/i.test(env?.userAgent || '');
}

/**
 * Chooser options.
 * mode 'all': every nearby device.
 * mode 's50': OR of separate filters. One filter object is an AND, so services, namePrefix, and manufacturerData are separate objects.
 * includeManufacturerData is for Chrome/Edge. Leave it off on Bluefy.
 */
export function deviceRequestOptions({ mode = 'all', includeManufacturerData = false, extraServices = [] } = {}) {
  const optionalServices = [...new Set([
    ...CANDIDATE_SERVICES,
    ...adapters.flatMap(a => a.optionalServices || []),
    ...extraServices,
  ].map(canonicalUuid))];
  if (mode !== 's50') return { acceptAllDevices: true, optionalServices };
  const filters = [
    { services: [S50_FFF0] },
    ...S50_TRANSPORTS.map(t => ({ services: [t.service] })),
    ...S50_NAME_PREFIXES.map(namePrefix => ({ namePrefix })),
  ];
  if (includeManufacturerData) filters.push({ manufacturerData: [{ companyIdentifier: TUYA_COMPANY_ID }] });
  return { filters, optionalServices };
}

/** Raw name, message, and code from a DOMException, an Error, or Bluefy's bare numeric rejection. */
export function bleErrorFacts(err) {
  if (typeof err === 'number' && Number.isFinite(err)) return { name: '', message: String(err), code: err };
  if (typeof err === 'string') {
    const message = err.trim();
    return { name: '', message, code: /^-?\d+$/.test(message) ? Number(message) : null };
  }
  const name = err?.name != null ? String(err.name) : '';
  const message = err?.message != null ? String(err.message) : '';
  let code = null;
  if (typeof err?.code === 'number' && Number.isFinite(err.code)) code = err.code;
  else if (typeof err?.code === 'string' && /^-?\d+$/.test(err.code.trim())) code = Number(err.code.trim());
  else if (/^-?\d+$/.test(message.trim())) code = Number(message.trim());
  return { name, message, code };
}

export function bleErrorRecord(err, step, device) {
  const facts = bleErrorFacts(err);
  const friendly = explainBleError(err, step).message;
  const deviceName = device?.name || '';
  const deviceId = device?.id || '';
  const lines = [
    friendly,
    `step: ${step}`,
    `name: ${facts.name || '(none)'}`,
    `message: ${facts.message || '(none)'}`,
    `code: ${facts.code == null ? '(none)' : facts.code}`,
  ];
  if (device) lines.push(`device: ${deviceName || '(no name)'} (${deviceId || 'no id'})`);
  return {
    t: 'error', step, name: facts.name, message: facts.message, code: facts.code,
    deviceName: deviceName || undefined, deviceId: deviceId || undefined,
    friendly, msg: lines.join('\n'),
  };
}

export function explainBleError(err, step) {
  const facts = bleErrorFacts(err);
  const name = facts.name;
  const raw = facts.message;
  const low = raw.toLowerCase();
  // Bluefy rejects requestDevice() with the number 2 when the chooser is cancelled or Bluetooth is off
  // (Joy-Con Web Bluetooth demo: `if (isBluefy && error === 2)`). The same number from a later GATT
  // call is not that chooser event.
  if ((facts.code === 2 || raw.trim() === '2') && (name === '' || name === 'Error')) {
    if (step && step !== 'requestDevice') {
      return { code: 'gatt', tone: 'error', message: `Bluetooth returned code 2 during ${step}. That is a failed GATT call, not a closed device list.` };
    }
    return { code: 'cancelled', tone: 'info', message: 'Bluefy returned code 2. That is what it returns when the device list is closed with nothing selected, and also when Bluetooth is turned off. Turn Bluetooth on, then use Find my S50. If the rows have no name, compare the list with the meter off and with it on.' };
  }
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
    return { code: 'gesture', tone: 'warn', message: 'The browser blocked the device list because the request did not start from a tap. Press Find my S50 or Show all devices again.' };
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

function abortScan(log, err, step, device) {
  const rec = bleErrorRecord(err, step, device);
  log(rec);
  const wrapped = new Error(rec.msg);
  wrapped.bleLogged = true;
  wrapped.step = step;
  wrapped.name = rec.name || 'Error';
  wrapped.code = rec.code;
  throw wrapped;
}

function isChooserDismissed(err) {
  const facts = bleErrorFacts(err);
  if ((facts.code === 2 || facts.message.trim() === '2') && (facts.name === '' || facts.name === 'Error')) return true;
  if (facts.name === 'NotFoundError' && /cancel|chooser/.test(facts.message.toLowerCase())) return true;
  if (facts.name === 'AbortError' || facts.name === 'NotAllowedError') return true;
  return false;
}

/** A thrown filter error, not a person closing the list. Bluefy's code 2 must not land here. */
function isBadFilter(err) {
  const facts = bleErrorFacts(err);
  if (isChooserDismissed(err)) return false;
  if (facts.name !== 'TypeError' && facts.name !== 'NotSupportedError') return false;
  return /manufacturer|filter|company/i.test(facts.message);
}

async function discoverServices(gatt, log, device) {
  const found = new Map();
  const remember = s => { if (s?.uuid) found.set(canonicalUuid(s.uuid), s); };
  try {
    const list = [...await gatt.getPrimaryServices()];
    log({ t: 'services', step: 'getPrimaryServices', count: list.length, uuids: list.map(s => s.uuid), deviceName: device.name || undefined, deviceId: device.id || undefined });
    list.forEach(remember);
  } catch (e) {
    log(bleErrorRecord(e, 'getPrimaryServices', device));
  }
  // Do not call getPrimaryService for UUIDs the device did not return. On Bluefy a missing
  // service rejects with code 2, which flooded Nathan's log. optionalServices still has to
  // name FFF0 before connect, or Chrome will not return it from getPrimaryServices().
  if (!found.size) {
    log({ t: 'notice', step: 'discover', msg: 'getPrimaryServices() returned nothing. No further service probes were made.' });
  }
  return [...found.values()];
}

/** Connect and log GATT traffic. Call this directly from a tap — do not await anything first.
 *  mode 's50' narrows the chooser. mode 'all' shows every device. env is injectable for tests. */
export async function scan(log = () => {}, env = currentBleEnv(), mode = 'all') {
  const avail = bleAvailability(env);
  if (!avail.supported) {
    const err = new Error(avail.summary || avail.title);
    err.name = avail.reason === 'insecure' ? 'SecurityError' : 'NotSupportedError';
    err.code = avail.reason;
    throw err;
  }
  const bluefy = isBluefy(env);
  let includeManufacturerData = mode === 's50' && !bluefy;
  let options = deviceRequestOptions({ mode, includeManufacturerData });
  log({
    t: 'request', step: 'requestDevice', mode, bluefy, manufacturerData: includeManufacturerData,
    acceptAllDevices: !!options.acceptAllDevices, filters: options.filters || null, optionalServices: options.optionalServices,
  });
  if (mode === 's50' && bluefy) {
    log({ t: 'notice', msg: 'Bluefy does not apply manufacturerData filters (a filter that uses one matches nothing). Find my S50 is using service FFF0 and the name prefixes (S50_, S50, Mileseey, MS).' });
  }
  let dev;
  try {
    dev = await env.bluetoothApi.requestDevice(options);
  } catch (e) {
    if (includeManufacturerData && isBadFilter(e)) {
      log(bleErrorRecord(e, 'requestDevice', null));
      log({ t: 'notice', msg: 'The browser rejected the manufacturerData filter. Retrying Find my S50 with the service UUIDs and name prefixes only.' });
      includeManufacturerData = false;
      options = deviceRequestOptions({ mode: 's50', includeManufacturerData: false });
      log({ t: 'request', step: 'requestDevice', mode, bluefy, manufacturerData: false, filters: options.filters, optionalServices: options.optionalServices, retry: true });
      try { dev = await env.bluetoothApi.requestDevice(options); }
      catch (e2) { abortScan(log, e2, 'requestDevice', null); }
    } else abortScan(log, e, 'requestDevice', null);
  }
  return openMeter(dev, log);
}

export const BATTERY_LEVEL_UUID = '00002a19-0000-1000-8000-00805f9b34fb';

/** Battery Level is one byte, 0–100. Anything else is not a percentage. */
export function parseBatteryLevel(view) {
  if (!view || typeof view.getUint8 !== 'function' || view.byteLength < 1) return null;
  const n = view.getUint8(0);
  return n <= 100 ? n : null;
}

/** A previously permitted device, preferring the last id, then the last name, then an S50-like name. */
export function pickReconnectTarget(devices, last) {
  const list = Array.isArray(devices) ? devices.filter(Boolean) : [];
  if (last?.id) {
    const byId = list.find(d => d.id === last.id);
    if (byId) return byId;
  }
  if (last?.name) {
    const byName = list.find(d => d.name === last.name);
    if (byName) return byName;
  }
  return list.find(d => /^(S50_|S50\b|Mileseey|MS)/i.test(d.name || '')) || null;
}

/** GATT setup after a device is already chosen. Same reads and notifications as a fresh scan. Nothing is written. */
export async function openMeter(dev, log = () => {}) {
  const deviceInfo = { name: dev?.name || '', id: dev?.id || '' };
  log({ t: 'device', step: 'requestDevice', name: deviceInfo.name, id: deviceInfo.id, msg: `Device selected: ${deviceInfo.name || '(no name)'} (${deviceInfo.id || 'no id'})` });
  dev.addEventListener?.('gattserverdisconnected', () => log({
    t: 'disconnected', step: 'gattserverdisconnected', name: deviceInfo.name, id: deviceInfo.id,
    msg: `The meter disconnected${deviceInfo.name ? ` (${deviceInfo.name})` : ''}. It keeps only one Bluetooth connection. Close Smart Life if it is open, then connect again.`,
  }));
  let gatt;
  try { gatt = await dev.gatt.connect(); }
  catch (e) { abortScan(log, e, 'gatt.connect', deviceInfo); }
  log({ t: 'connected', step: 'gatt.connect', name: deviceInfo.name, id: deviceInfo.id, msg: `GATT connected: ${deviceInfo.name || '(no name)'} (${deviceInfo.id || 'no id'})` });
  const services = await discoverServices(gatt, log, deviceInfo);
  let sawTuya = false; let sawFff1 = false; let fff2 = null;
  for (const s of services) {
    const note = serviceNote(s.uuid);
    if (isTuyaService(s.uuid)) sawTuya = true;
    let chars = [];
    try { chars = [...await s.getCharacteristics()]; }
    catch (e) {
      const rec = bleErrorRecord(e, 'getCharacteristics', deviceInfo);
      rec.uuid = s.uuid;
      log(rec);
      log({ t: 'service', step: 'getCharacteristics', uuid: s.uuid, note, characteristics: [], name: deviceInfo.name, id: deviceInfo.id });
      continue;
    }
    const described = chars.map(c => ({ uuid: c.uuid, props: characteristicProps(c.properties) }));
    log({ t: 'service', step: 'getCharacteristics', uuid: s.uuid, note, characteristics: described, name: deviceInfo.name, id: deviceInfo.id });
    if (isOadService(s.uuid)) {
      log({ t: 'notice', step: 'oad-skip', msg: 'TI OAD firmware-update service (F000FFC0). Not read, not subscribed, not written.' });
      continue;
    }
    for (const c of chars) {
      const props = characteristicProps(c.properties);
      const cu = canonicalUuid(c.uuid);
      if (cu === S50_FFF2) fff2 = c;
      log({ t: 'char', step: 'getCharacteristics', service: s.uuid, uuid: c.uuid, props: props.join(','), name: deviceInfo.name, id: deviceInfo.id });
      // FFF2 may be written only by an explicit, documented command. None is known for this meter, so nothing is written.
      if (c.properties?.read && cu !== S50_FFF1) {
        try {
          const v = await c.readValue();
          const battery = cu === BATTERY_LEVEL_UUID ? parseBatteryLevel(v) : null;
          log({ t: 'read', step: 'readValue', uuid: c.uuid, hex: toHex(v), ascii: asciiOf(v), name: deviceInfo.name, id: deviceInfo.id, ...(battery != null ? { battery } : {}) });
        } catch (e) {
          const rec = bleErrorRecord(e, 'readValue', deviceInfo);
          rec.uuid = c.uuid;
          log(rec);
        }
      }
      const notify = c.properties?.notify || c.properties?.indicate;
      const onSerial = isS50SerialService(s.uuid);
      if (notify && (!onSerial || cu === S50_FFF1)) {
        if (cu === S50_FFF1) sawFff1 = true;
        try {
          await c.startNotifications();
          let frameBuf = new Uint8Array(0);
          c.addEventListener('characteristicvaluechanged', e => {
            const dv = e.target.value;
            const emit = (payload, decoded, msg) => {
              const view = payload instanceof DataView ? payload : new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
              const hit = adapters.map(a => a.match?.(dev) && a.decode(s.uuid, c.uuid, view)).find(Boolean);
              const unknown = decoded?.unknown ? `Unknown ${decoded.tag} frame` : (decoded?.rejected ? 'checksum mismatch' : undefined);
              log({ t: 'notify', step: 'characteristicvaluechanged', service: s.uuid, uuid: c.uuid, hex: toHex(view), ascii: asciiOf(view), guesses: guessDecodes(view), decoded: decoded || hit || null, msg: msg || unknown, name: deviceInfo.name, id: deviceInfo.id });
            };
            if (cu !== S50_FFF1) { emit(dv, decodeS50Payload(dv)); return; }
            const assembled = pushS50Bytes(frameBuf, dv);
            frameBuf = assembled.buf;
            if (!assembled.events.length) {
              emit(dv, null, 'partial APP:DIST');
              return;
            }
            for (const ev of assembled.events) {
              if (ev.raw) emit(ev.raw, decodeS50Payload(ev.raw));
              else emit(ev.frame, ev.decoded, ev.decoded?.text);
            }
          });
          log({ t: 'subscribed', step: 'startNotifications', uuid: c.uuid, name: deviceInfo.name, id: deviceInfo.id });
        } catch (e) {
          const rec = bleErrorRecord(e, 'startNotifications', deviceInfo);
          rec.uuid = c.uuid;
          log(rec);
        }
      }
    }
  }
  if (sawTuya) log({ t: 'notice', msg: TUYA_NOTICE });
  if (sawFff1) log({ t: 'notice', msg: 'FFF1 notifications are on. Press the measure button on the meter. This connection stays up if you open Live or a room. Nothing is written to FFF2. The TI OAD service is not touched.' });
  return { device: dev, disconnect: () => dev.gatt.disconnect(), fff2 };
}

export function bytesOf(dv) {
  return new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
}
export function asciiOf(dv) {
  return Array.from(bytesOf(dv), b => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
}

const UNIT_KIND = [
  ['m3', 'volume', n => n], ['m³', 'volume', n => n],
  ['m2', 'area', n => n], ['m²', 'area', n => n],
  ['mm', 'length', n => n * 0.001], ['cm', 'length', n => n * 0.01],
  ['ft', 'length', n => n * 0.3048], ['in', 'length', n => n * 0.0254],
  ['m', 'length', n => n],
];

/** Pull a number-with-unit out of an ASCII fragment. Returns canonical SI (m, m², or m³). */
export function parseDistanceText(text) {
  const src = String(text || '');
  const ftin = src.match(/(\d+)\s*ft\s*0*(\d+(?:\.\d+)?)\s*in/i);
  if (ftin) {
    const feet = Number(ftin[1]); const inches = Number(ftin[2]);
    return { value: (feet + inches / 12) * 0.3048, unit: 'ftin', kind: 'length', text: `${feet} ft ${inches} in`, how: 'ftin' };
  }
  const re = /(-?\d+(?:\.\d+)?)\s*(m3|m³|m2|m²|mm|cm|ft|in|m)(?![a-z0-9])/ig;
  let last = null; let m;
  while ((m = re.exec(src))) last = m;
  if (!last) return null;
  const n = Number(last[1]);
  const spec = UNIT_KIND.find(([u]) => u.toLowerCase() === last[2].toLowerCase());
  if (!spec || !Number.isFinite(n)) return null;
  return { value: spec[2](n), unit: spec[0].replace('³', '3').replace('²', '2'), kind: spec[1], text: `${n} ${last[2]}`, how: 'unit' };
}

/** Metres per raw count. Nathan's shots are 0.1 mm per count. Change this one constant if the display disagrees. */
export const S50_DIST_SCALE_M = 1e-4;
/** Square metres per raw area count on a long APP:DIST frame (0.001 m²). */
export const S50_AREA_SCALE_M2 = 0.001;
/** Cubic metres per raw volume count (0.001 m³). */
export const S50_VOL_SCALE_M3 = 0.001;
/** 0x7fffffff in a long-frame field means "not filled in yet". */
export const S50_EMPTY = 0x7fffffff;
export const S50_MODE_AREA = 0x05;
export const S50_MODE_VOLUME = 0x06;
export const S50_MODE_PYTHAGORAS = 0x0a;
export const S50_FLAG_INTERMEDIATE = 0x0001;
export const S50_FLAG_FINAL = 0x0080;
const APP_DIST = [0x41, 0x50, 0x50, 0x3a, 0x44, 0x49, 0x53, 0x54];

/** CRC-16/XMODEM: poly 0x1021, init 0, no reflection, xorout 0. The S50 stores it little-endian. */
export function crc16Xmodem(bytes, start = 0, end = bytes.length) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) crc = ((crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1)) & 0xffff;
  }
  return crc;
}

function appTag(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0x41 || bytes[1] !== 0x50 || bytes[2] !== 0x50 || bytes[3] !== 0x3a) return '';
  let tag = 'APP:';
  for (let i = 4; i < bytes.length && bytes[i] >= 0x20 && bytes[i] < 0x7f; i++) {
    tag += String.fromCharCode(bytes[i]);
    if (tag.length >= 16) break;
  }
  return tag;
}

function u32le(bytes, i) {
  return ((bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0);
}
function optionalCount(bytes, i) {
  const n = u32le(bytes, i);
  return n === S50_EMPTY ? null : n;
}
function asMeters(counts) { return counts == null ? null : counts * S50_DIST_SCALE_M; }

/** Area, volume, and Pythagoras share the long frame, but [18]/[22]/[26]/[30] mean different things. */
function longFields(bytes, mode, final, flags) {
  const c18 = optionalCount(bytes, 18);
  const c22 = optionalCount(bytes, 22);
  const c26 = optionalCount(bytes, 26);
  const c30 = optionalCount(bytes, 30);
  if (mode === S50_MODE_VOLUME) {
    return {
      volumeCounts: c18, volume: c18 == null ? null : c18 * S50_VOL_SCALE_M3,
      side3Counts: c22, side3: asMeters(c22),
      side2Counts: c26, side2: asMeters(c26),
      side1Counts: c30, side1: asMeters(c30),
      step: final ? 3 : flags, steps: 3,
    };
  }
  if (mode === S50_MODE_PYTHAGORAS) {
    const inputs = [c22, c26].filter(c => c != null).map(c => ({ counts: c, meters: c * S50_DIST_SCALE_M }));
    inputs.sort((a, b) => b.meters - a.meters);
    return {
      resultCounts: c18, result: asMeters(c18),
      hyp: inputs[0]?.meters ?? null, hypCounts: inputs[0]?.counts ?? null,
      leg: inputs[1]?.meters ?? null, legCounts: inputs[1]?.counts ?? null,
      step: final ? 2 : flags, steps: 2,
    };
  }
  return {
    areaCounts: c18, area: c18 == null ? null : c18 * S50_AREA_SCALE_M2,
    perimeterCounts: c22, perimeter: asMeters(c22),
    side2Counts: c26, side2: asMeters(c26),
    side1Counts: c30, side1: asMeters(c30),
  };
}

/**
 * Decode one complete APP:DIST frame (20 bytes for a distance, 36 for area) or another FFF1 payload.
 * The CRC covers every byte before it. Its end is `10 + length`, from the length byte, not a fixed 18.
 * A bad checksum is still parsed (`checksumOk: false`, `rejected: true`) so the lab can show it, and callers drop it.
 */
export function decodeS50Payload(dv) {
  const bytes = bytesOf(dv);
  const tag = appTag(bytes);
  if (tag === 'APP:DIST' && bytes.length >= 10) {
    const len = bytes[8];
    const total = 10 + len + 2;
    if (len >= 8 && bytes.length >= total) {
      const crcAt = 10 + len;
      const stored = bytes[crcAt] | (bytes[crcAt + 1] << 8);
      const calc = crc16Xmodem(bytes, 0, crcAt);
      const counts = u32le(bytes, 10);
      const mode = bytes[15] || 0;
      const flags = bytes[16] | (bytes[17] << 8);
      const distance = counts * S50_DIST_SCALE_M;
      const checksumOk = calc === stored;
      const base = {
        tag, how: 'app-dist', checksum: 'CRC-16/XMODEM', checksumOk, rejected: !checksumOk,
        counts, flags, mode, distance, frameLength: total,
        final: (flags & S50_FLAG_FINAL) !== 0,
        intermediate: (flags & S50_FLAG_FINAL) === 0,
      };
      if (len >= 24) Object.assign(base, longFields(bytes, mode, base.final, flags));
      if (!checksumOk) {
        return { ...base, value: distance, unit: 'm', kind: 'length', text: `${distance.toFixed(4)} m` };
      }
      if (mode === S50_MODE_AREA && base.final && base.area != null) {
        return { ...base, value: base.area, unit: 'm2', kind: 'area', modeName: 'area', text: `${base.area.toFixed(3)} m²` };
      }
      if (mode === S50_MODE_VOLUME && base.final && base.volume != null) {
        return { ...base, value: base.volume, unit: 'm3', kind: 'volume', modeName: 'volume', progress: false, text: `${base.volume.toFixed(3)} m³` };
      }
      if (mode === S50_MODE_VOLUME && !base.final) {
        return { ...base, value: distance, unit: 'm', kind: 'length', modeName: 'volume', progress: true, text: `Volume ${flags}/3` };
      }
      if (mode === S50_MODE_PYTHAGORAS && base.final && base.result != null) {
        return { ...base, value: base.result, unit: 'm', kind: 'length', modeName: 'pythagoras', progress: false, text: `${base.result.toFixed(4)} m` };
      }
      if (mode === S50_MODE_PYTHAGORAS && !base.final) {
        return { ...base, value: distance, unit: 'm', kind: 'length', modeName: 'pythagoras', progress: true, text: `Pythagoras ${flags}/2` };
      }
      if (mode !== 0 && mode !== S50_MODE_AREA) {
        return { ...base, value: distance, unit: 'm', kind: 'length', modeName: `mode ${mode}`, unknownMode: true, text: `mode ${mode} · ${distance.toFixed(4)} m` };
      }
      return { ...base, value: distance, unit: 'm', kind: 'length', modeName: mode === S50_MODE_AREA ? 'area' : 'distance', text: `${distance.toFixed(4)} m` };
    }
  }
  if (tag.startsWith('APP:') && tag !== 'APP:DIST') {
    return { unknown: true, tag, value: null, how: 'app-unknown' };
  }
  if (bytes.length >= 6 && bytes[0] === 0x00 && bytes[1] === 0xff && bytes[2] === 0x01 && bytes[3] === 0x44) {
    let end = bytes.indexOf(0x17);
    if (end < 4) end = bytes.length;
    const text = new TextDecoder().decode(bytes.subarray(4, end));
    const parsed = parseDistanceText(text);
    if (parsed) return { ...parsed, how: 'fff1-frame' };
  }
  const parsed = parseDistanceText(asciiOf(dv));
  return parsed ? { ...parsed, how: 'ascii' } : null;
}

function concatBytes(a, b) {
  const left = a?.length ? a : new Uint8Array(0);
  const right = b?.length ? b : new Uint8Array(0);
  if (!left.length) return right.slice();
  if (!right.length) return left.slice();
  const out = new Uint8Array(left.length + right.length);
  out.set(left, 0);
  out.set(right, left.length);
  return out;
}
function isAppDistAt(buf, i) {
  if (i < 0 || i + APP_DIST.length > buf.length) return false;
  for (let k = 0; k < APP_DIST.length; k++) if (buf[i + k] !== APP_DIST[k]) return false;
  return true;
}
function findAppDist(buf) {
  const n = APP_DIST.length;
  for (let i = 0; i <= buf.length - n; i++) if (isAppDistAt(buf, i)) return i;
  return -1;
}
function tagPrefixTail(buf) {
  const max = Math.min(APP_DIST.length - 1, buf.length);
  for (let n = max; n > 0; n--) {
    let ok = true;
    for (let k = 0; k < n; k++) if (buf[buf.length - n + k] !== APP_DIST[k]) { ok = false; break; }
    if (ok) return n;
  }
  return 0;
}

/**
 * Append one FFF1 notification. A long APP:DIST may arrive in pieces; the length byte says when it is complete.
 * `events` are either `{ raw }` (not an APP:DIST frame) or `{ frame, decoded, rejected }`.
 */
export function pushS50Bytes(buf, chunk) {
  const piece = chunk instanceof Uint8Array ? chunk : bytesOf(chunk);
  let data = concatBytes(buf, piece);
  const events = [];
  while (data.length) {
    const at = findAppDist(data);
    if (at < 0) {
      const keep = tagPrefixTail(data);
      if (data.length > keep) events.push({ raw: data.slice(0, data.length - keep) });
      data = data.slice(data.length - keep);
      break;
    }
    if (at > 0) {
      events.push({ raw: data.slice(0, at) });
      data = data.slice(at);
    }
    if (data.length < 10) break;
    const len = data[8];
    if (len < 8 || len > 48) { data = data.slice(1); continue; }
    const total = 10 + len + 2;
    if (data.length < total) break;
    const frame = data.slice(0, total);
    data = data.slice(total);
    const decoded = decodeS50Payload(frame);
    events.push({ frame, decoded, rejected: !decoded || decoded.checksumOk === false });
  }
  return { buf: data, events };
}

/**
 * No Mileseey S50 start command is published. The closest public laser with FFF0 / FFF1 notify /
 * FFF2 write (UNI-T LM60BS) gets readings when the physical button is pressed and does not
 * document a write that starts a measurement. FFF2 on this meter reads back the firmware
 * version, so it is not a measurement register. Null means the button must not write.
 */
export const S50_FFF2_START = null;

/** Write bytes to FFF2 only. Refuses the TI OAD service and any other characteristic. Logs the exact bytes first. */
export async function writeFff2(characteristic, bytes, log = () => {}, device) {
  const uuid = canonicalUuid(characteristic?.uuid || '');
  if (isOadService(characteristic?.service) || uuid.startsWith('f000ffc') || uuid !== S50_FFF2) {
    const err = new Error('Refusing to write. Only FFF2 on the serial service may be written, and only a documented command. The OAD firmware service is never written.');
    err.name = 'NotSupportedError';
    throw err;
  }
  if (!bytes || !bytes.length) {
    log({ t: 'notice', step: 'writeValue', uuid: characteristic.uuid, deviceName: device?.name, deviceId: device?.id, msg: 'Send start command was pressed. Nothing was written to FFF2: no start command is documented for the S50.' });
    return { sent: false, hex: '' };
  }
  const payload = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const hex = toHex(new DataView(payload.buffer, payload.byteOffset, payload.byteLength));
  log({ t: 'write', step: 'writeValue', uuid: characteristic.uuid, hex, deviceName: device?.name, deviceId: device?.id, msg: `Writing ${payload.length} byte(s) to FFF2: ${hex}` });
  if (typeof characteristic.writeValue === 'function' && characteristic.properties?.write !== false) await characteristic.writeValue(payload);
  else if (typeof characteristic.writeValueWithoutResponse === 'function') await characteristic.writeValueWithoutResponse(payload);
  else throw new Error('FFF2 cannot be written');
  log({ t: 'wrote', step: 'writeValue', uuid: characteristic.uuid, hex, deviceName: device?.name, deviceId: device?.id, msg: `Wrote ${hex} to FFF2` });
  return { sent: true, hex };
}

/** Pretty JSON for copy, share, and download. The version is the first entry. */
export function bleLogDocument(logs, version = APP_VERSION) {
  return JSON.stringify([{ t: 'version', app: 'MeasureLedger', version }, ...(logs || [])], null, 1);
}

/** Bluefy and other iOS WKWebViews ignore <a download>. Desktop browsers do not. */
export function anchorDownloadWorks(ua = '') {
  return !/Bluefy|iPhone|iPad|iPod/i.test(String(ua || ''));
}

const SHORT_SERVICE = {
  '0000a201-0000-1000-8000-00805f9b34fb': 'a201',
  '0000fd50-0000-1000-8000-00805f9b34fb': 'fd50',
  '0000ffe0-0000-1000-8000-00805f9b34fb': 'ffe0',
  '0000fff0-0000-1000-8000-00805f9b34fb': 'fff0',
  '0000ffb0-0000-1000-8000-00805f9b34fb': 'ffb0',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e': 'nus',
  '0000180a-0000-1000-8000-00805f9b34fb': '180a',
  '0000180f-0000-1000-8000-00805f9b34fb': '180f',
  '0000fee7-0000-1000-8000-00805f9b34fb': 'fee7',
  '0000ae30-0000-1000-8000-00805f9b34fb': 'ae30',
};

/** Drop the long optionalServices UUID list. The count and short names stay. */
export function compactLogEntry(entry) {
  if (!entry || !Array.isArray(entry.optionalServices)) return entry;
  const services = entry.optionalServices.map(u => SHORT_SERVICE[canonicalUuid(u)] || String(u).slice(0, 8));
  const { optionalServices, ...rest } = entry;
  return { ...rest, optionalServices: `${optionalServices.length} services: ${services.join(', ')}` };
}

/** One screen line per entry. Compact is the readable default. */
export function formatLogLines(logs, { compact = true, time = at => (at ? new Date(at).toLocaleTimeString() : '') } = {}) {
  return (logs || []).map(e => {
    const src = compact ? compactLogEntry(e) : e;
    const { t, at, ...rest } = src;
    return `${time(at)} ${t} ${JSON.stringify(rest)}`.trim();
  }).join('\n');
}

/** Copy via the async clipboard, then a hidden textarea and execCommand. */
export async function copyLogText(text, env = {}) {
  const nav = env.navigator ?? globalThis.navigator;
  const doc = env.document ?? globalThis.document;
  if (typeof nav?.clipboard?.writeText === 'function') {
    try {
      await nav.clipboard.writeText(text);
      return { ok: true, via: 'clipboard' };
    } catch { /* Bluefy may reject the async clipboard; try the old path. */ }
  }
  if (!doc?.body || typeof doc.execCommand !== 'function' || typeof doc.createElement !== 'function') {
    return { ok: false, via: 'none', error: 'copy-unavailable' };
  }
  const ta = doc.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '0';
  ta.style.left = '0';
  ta.style.opacity = '0';
  doc.body.appendChild(ta);
  ta.focus?.();
  ta.select?.();
  let ok = false;
  try { ok = !!doc.execCommand('copy'); } catch { ok = false; }
  ta.remove?.();
  return ok ? { ok: true, via: 'execCommand' } : { ok: false, via: 'execCommand', error: 'copy-failed' };
}

/** Share a .txt file when the browser allows it, otherwise the log text. */
export async function shareLogText(text, filename, env = {}) {
  const nav = env.navigator ?? globalThis.navigator;
  if (typeof nav?.share !== 'function') return { ok: false, via: 'none', error: 'share-unavailable' };
  const FileCtor = env.File ?? globalThis.File;
  const file = typeof FileCtor === 'function' ? new FileCtor([text], filename, { type: 'text/plain' }) : null;
  const canFile = !!(file && nav.canShare?.({ files: [file] }));
  try {
    if (canFile) {
      await nav.share({ files: [file], title: filename, text });
      return { ok: true, via: 'file' };
    }
    await nav.share({ title: filename, text });
    return { ok: true, via: 'text' };
  } catch (e) {
    if (e?.name === 'AbortError') return { ok: false, via: canFile ? 'file' : 'text', error: 'cancelled' };
    if (canFile) {
      try {
        await nav.share({ title: filename, text });
        return { ok: true, via: 'text' };
      } catch (e2) {
        if (e2?.name === 'AbortError') return { ok: false, via: 'text', error: 'cancelled' };
        return { ok: false, via: 'text', error: e2?.message || 'share-failed' };
      }
    }
    return { ok: false, via: 'text', error: e?.message || 'share-failed' };
  }
}
