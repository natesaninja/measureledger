/** Recent S50 shots. Stored in localStorage so a disconnect or reload keeps them. */
import { formatArea, formatLength, formatVolume } from './units.js';

export const LIVE_KEY = 'measureledger.live';
export const LIVE_MAX = 100;

export function emptyLive() { return { readings: [] }; }

export function loadLive(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(LIVE_KEY);
    const obj = raw ? JSON.parse(raw) : null;
    const readings = Array.isArray(obj?.readings) ? obj.readings.filter(r => r && r.value != null) : [];
    return { readings: readings.slice(0, LIVE_MAX), repeat: obj?.repeat || null, group: obj?.group || null };
  } catch { return emptyLive(); }
}

export function saveLive(state, storage = globalThis.localStorage) {
  const body = { readings: (state?.readings || []).slice(0, LIVE_MAX) };
  if (state?.repeat?.on || state?.repeat?.shots?.length) body.repeat = state.repeat;
  if (state?.group?.shots?.length || state?.group?.held) body.group = state.group;
  storage?.setItem?.(LIVE_KEY, JSON.stringify(body));
}

/** A decoded APP:DIST becomes one history row. A bad CRC, an unknown tag, a progress shot, or an empty value does not. */
export function readingFromDecoded(decoded, meta = {}) {
  if (!decoded || decoded.unknown || decoded.rejected || decoded.progress || decoded.checksumOk === false) return null;
  if (decoded.value == null || !Number.isFinite(decoded.value)) return null;
  return {
    id: meta.id || `live_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    at: meta.at || new Date().toISOString(),
    value: decoded.value,
    kind: decoded.kind || 'length',
    counts: decoded.counts ?? null,
    hex: meta.hex || '',
    deviceName: meta.deviceName || '',
    deviceId: meta.deviceId || '',
    checksumOk: true,
    mode: decoded.mode ?? null,
    modeName: decoded.modeName || '',
    final: !!decoded.final,
    side1: decoded.side1 ?? null,
    side2: decoded.side2 ?? null,
    side3: decoded.side3 ?? null,
    side1Counts: decoded.side1Counts ?? null,
    side2Counts: decoded.side2Counts ?? null,
    side3Counts: decoded.side3Counts ?? null,
    perimeter: decoded.perimeter ?? null,
    hyp: decoded.hyp ?? null,
    leg: decoded.leg ?? null,
    hypCounts: decoded.hypCounts ?? null,
    legCounts: decoded.legCounts ?? null,
    text: decoded.text || '',
  };
}

/** One line for Live and the lab. Area, volume, and Pythagoras are each a single result. */
export function formatLiveReading(row, unit = 'ftin', denom = 16, ftDigits = 3) {
  if (!row || row.value == null) return { hero: '—', detail: '', line: '—' };
  const len = v => formatLength(v, unit, { denom, ftDigits });
  const opts = { ftDigits };
  if (row.shots?.length > 1 && (row.kind === 'length' || !row.kind)) {
    const hero = len(row.value);
    const bits = row.shots.map(s => len(s.value ?? s));
    const detail = `${row.shots.length} shots · spread ${len(row.spread)} · ${bits.join(', ')}`;
    return { hero, detail, line: `${hero} (${detail})` };
  }
  if (row.progress && row.step && row.steps) {
    const name = row.modeName === 'volume' ? 'Volume' : 'Pythagoras';
    const line = `${name} ${row.step}/${row.steps}: ${len(row.distance ?? row.value)}`;
    return { hero: line, detail: '', line };
  }
  if (row.modeName && /^mode \d+$/.test(row.modeName)) {
    const hero = len(row.value);
    const line = `${row.modeName} · ${hero}`;
    return { hero, detail: row.modeName, line };
  }
  if (row.kind === 'area') {
    const area = formatArea(row.value, unit, opts);
    const bits = [];
    if (row.side1 != null && row.side2 != null) bits.push(`${len(row.side1)} × ${len(row.side2)}`);
    if (row.perimeter != null) bits.push(`perimeter ${len(row.perimeter)}`);
    const detail = bits.join(', ');
    return { hero: area, detail, line: detail ? `${area} (${detail})` : area };
  }
  if (row.kind === 'volume') {
    const vol = formatVolume(row.value, unit, opts);
    const sides = [row.side1, row.side2, row.side3].filter(v => v != null).map(len);
    const detail = sides.join(' × ');
    return { hero: vol, detail, line: detail ? `${vol} (${detail})` : vol };
  }
  if (row.modeName === 'pythagoras' && row.hyp != null && row.leg != null) {
    const hero = len(row.value);
    const detail = `Pythagoras: hyp ${len(row.hyp)}, leg ${len(row.leg)}`;
    return { hero, detail, line: `${hero} (${detail})` };
  }
  const line = len(row.value);
  return { hero: line, detail: '', line };
}

/** Newest first. Keeps at most LIVE_MAX rows. */
export function pushReading(state, reading, max = LIVE_MAX) {
  if (!reading) return state || emptyLive();
  const prev = state?.readings || [];
  return { readings: [reading, ...prev.filter(r => r.id !== reading.id)].slice(0, max) };
}

export function clearLive() { return emptyLive(); }

export function agoText(at, now = Date.now()) {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
