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

/** Bluetooth SIG company id for Tuya. Web Bluetooth's manufacturerData filter takes this number, not the on-air byte order. */
export const TUYA_COMPANY_ID = 0x07d0;

/** namePrefix is case-sensitive. Mileseey, S50, and MS are the prefixes to try; the other casings are the same prefixes. */
export const S50_NAME_PREFIXES = ['Mileseey', 'MILESEEY', 'MiLESEEY', 'S50', 's50', 'MS'];

export const S50_FIND_TIPS = [
  'Turn the meter on and wait until the Bluetooth icon is showing on its screen.',
  'Fully close Smart Life (swipe it away). The meter keeps only one Bluetooth connection.',
  'Find my S50 lists devices advertising Tuya service a201 or fd50, or whose name starts with Mileseey, S50, or MS. Chrome and Edge also match Tuya manufacturer id 0x07D0. Bluefy does not apply manufacturerData filters, so that check is skipped there.',
  'Rows are often unnamed in Bluefy. Open the list once with the meter off and once with it on. The row that shows up only when the meter is on is the S50.',
  'Show all devices is the wide list, for when the meter is not in the short one.',
];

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
  const friendly = explainBleError(err).message;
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

export function explainBleError(err) {
  const facts = bleErrorFacts(err);
  const name = facts.name;
  const raw = facts.message;
  const low = raw.toLowerCase();
  // Bluefy rejects requestDevice() with the number 2 when the chooser is cancelled or Bluetooth is off
  // (observed by the Joy-Con Web Bluetooth demo: `if (isBluefy && error === 2)`).
  if ((facts.code === 2 || raw.trim() === '2') && (name === '' || name === 'Error')) {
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
  // Always probe each requested UUID. Bluefy's getPrimaryServices() with no argument can come back empty
  // even when getPrimaryService(uuid) succeeds. A miss is logged and does not stop the others.
  for (const uuid of deviceRequestOptions().optionalServices) {
    if (found.has(uuid)) continue;
    try {
      const s = await gatt.getPrimaryService(uuid);
      remember(s);
      log({ t: 'service-hit', step: 'getPrimaryService', uuid, deviceName: device.name || undefined, deviceId: device.id || undefined });
    } catch (e) {
      const facts = bleErrorFacts(e);
      if (facts.name === 'NotFoundError') {
        log({ t: 'service-miss', step: 'getPrimaryService', uuid, name: facts.name, message: facts.message, code: facts.code, deviceName: device.name || undefined, deviceId: device.id || undefined });
      } else {
        const rec = bleErrorRecord(e, 'getPrimaryService', device);
        rec.uuid = uuid;
        log(rec);
      }
    }
  }
  if (!found.size) {
    log({ t: 'notice', step: 'discover', msg: 'No GATT services were returned. getPrimaryServices() and a separate getPrimaryService() for every requested UUID were both tried. The link may have dropped, or this browser hid the services.' });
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
    log({ t: 'notice', msg: 'Bluefy does not apply manufacturerData filters (a filter that uses one matches nothing). Find my S50 is using the Tuya service UUIDs and the name prefixes only.' });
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
  let sawTuya = false;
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
    for (const c of chars) {
      const props = characteristicProps(c.properties);
      log({ t: 'char', step: 'getCharacteristics', service: s.uuid, uuid: c.uuid, props: props.join(','), name: deviceInfo.name, id: deviceInfo.id });
      // Read and subscribe only. Never writeValue: a pairing write can lock the meter to this browser.
      if (c.properties?.read) {
        try { const v = await c.readValue(); log({ t: 'read', step: 'readValue', uuid: c.uuid, hex: toHex(v), name: deviceInfo.name, id: deviceInfo.id }); }
        catch (e) {
          const rec = bleErrorRecord(e, 'readValue', deviceInfo);
          rec.uuid = c.uuid;
          log(rec);
        }
      }
      if (c.properties?.notify || c.properties?.indicate) {
        try {
          await c.startNotifications();
          c.addEventListener('characteristicvaluechanged', e => {
            const dv = e.target.value;
            const hit = adapters.map(a => a.match?.(dev) && a.decode(s.uuid, c.uuid, dv)).find(Boolean);
            log({ t: 'notify', step: 'characteristicvaluechanged', service: s.uuid, uuid: c.uuid, hex: toHex(dv), guesses: guessDecodes(dv), decoded: hit || null, name: deviceInfo.name, id: deviceInfo.id });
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
  return { device: dev, disconnect: () => dev.gatt.disconnect() };
}

/** Pretty JSON for copy, share, and download. */
export function bleLogDocument(logs) {
  return JSON.stringify(logs, null, 1);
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
